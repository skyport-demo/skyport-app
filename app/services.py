"""Business rules: fares, seat holds, payment simulation and refunds.

Everything that is not HTTP lives here, so the routes in main.py stay thin and
the rules can be unit tested on their own.
"""
import secrets
from datetime import datetime, timedelta, timezone

HOLD_MINUTES = 15
TAX_RATE = 0.14              # 14% sales tax on the fare
SERVICE_FEE_PER_SEAT = 300.0  # flat airport/booking fee per seat, EGP
REFUND_RULES = [(72, 0.90), (24, 0.50), (0, 0.0)]  # hours before departure -> refund share


class BookingError(Exception):
    """A rule was broken; main.py turns it into the matching HTTP error."""

    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def parse_dt(value: str) -> datetime:
    """Parse an ISO timestamp and make sure it carries a timezone."""
    text = str(value).strip()
    # Python 3.10 and older reject the "Z" suffix that browsers send, so turn it
    # into an explicit UTC offset first
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def new_booking_ref() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(secrets.choice(alphabet) for _ in range(6))


def release_expired_holds(conn) -> int:
    """Free the seats of unpaid bookings whose 15 minute hold has run out."""
    now = utcnow().isoformat()
    expired = conn.execute(
        "SELECT booking_ref, flight_id FROM bookings"
        " WHERE status = 'PENDING' AND expires_at < ?",
        (now,),
    ).fetchall()
    for booking in expired:
        conn.execute(
            "UPDATE flight_seats SET is_available = 1"
            " WHERE flight_id = ? AND seat_id IN"
            " (SELECT seat_id FROM booking_seats WHERE booking_ref = ?)",
            (booking["flight_id"], booking["booking_ref"]),
        )
        conn.execute(
            "UPDATE bookings SET status = 'EXPIRED' WHERE booking_ref = ?",
            (booking["booking_ref"],),
        )
    return len(expired)


def quote(conn, flight_id: int, seat_ids):
    """Price a set of seats: base fare x class multiplier + tax + service fee."""
    flight = conn.execute(
        "SELECT * FROM flights WHERE flight_id = ?", (flight_id,)
    ).fetchone()
    if flight is None:
        raise BookingError("Flight not found", 404)

    placeholders = ",".join("?" for _ in seat_ids)
    rows = conn.execute(
        f"""SELECT s.seat_id, s.seat_number, s.seat_class, fs.is_available,
                   fc.multiplier, fc.baggage_kg, f.base_fare
            FROM seats s
            JOIN flight_seats fs ON fs.seat_id = s.seat_id AND fs.flight_id = ?
            JOIN flights f ON f.flight_id = fs.flight_id
            JOIN fare_classes fc ON fc.flight_id = f.flight_id
                                AND fc.seat_class = s.seat_class
            WHERE s.seat_id IN ({placeholders})""",
        [flight_id, *seat_ids],
    ).fetchall()

    if len(rows) != len(seat_ids):
        raise BookingError("One or more seats do not belong to this flight", 400)

    unavailable = [r["seat_number"] for r in rows if not r["is_available"]]
    if unavailable:
        raise BookingError(
            "Seats already taken: " + ", ".join(sorted(unavailable)), 409
        )

    lines = []
    subtotal = 0.0
    for row in rows:
        price = round(row["base_fare"] * row["multiplier"], 2)
        subtotal += price
        lines.append(
            {
                "seat_id": row["seat_id"],
                "seat_number": row["seat_number"],
                "seat_class": row["seat_class"],
                "price": price,
                "baggage_kg": row["baggage_kg"],
            }
        )
    subtotal = round(subtotal, 2)
    taxes = round(subtotal * TAX_RATE, 2)
    fees = round(SERVICE_FEE_PER_SEAT * len(lines), 2)
    return {
        "seats": lines,
        "subtotal": subtotal,
        "taxes": taxes,
        "fees": fees,
        "total": round(subtotal + taxes + fees, 2),
        "currency": "EGP",
    }


def create_booking(conn, user, flight_id: int, seat_ids, passenger_name=None):
    release_expired_holds(conn)

    flight = conn.execute(
        "SELECT * FROM flights WHERE flight_id = ?", (flight_id,)
    ).fetchone()
    if flight is None:
        raise BookingError("Flight not found", 404)
    if flight["status"] != "SCHEDULED":
        raise BookingError(f"Flight is {flight['status']}", 409)
    if parse_dt(flight["departure_time"]) <= utcnow():
        raise BookingError("This flight has already departed", 409)

    passenger = conn.execute(
        "SELECT * FROM passengers WHERE user_id = ?", (user["user_id"],)
    ).fetchone()
    if passenger is None:
        raise BookingError("Passenger profile missing for this account", 400)

    priced = quote(conn, flight_id, seat_ids)
    booking_ref = new_booking_ref()
    created_at = utcnow()
    expires_at = created_at + timedelta(minutes=HOLD_MINUTES)

    conn.execute("BEGIN IMMEDIATE")
    try:
        # Reserve every seat in one transaction: if any seat was taken in the
        # meantime the whole booking is rolled back, so two passengers can
        # never hold the same seat.
        for seat in priced["seats"]:
            cur = conn.execute(
                "UPDATE flight_seats SET is_available = 0"
                " WHERE flight_id = ? AND seat_id = ? AND is_available = 1",
                (flight_id, seat["seat_id"]),
            )
            if cur.rowcount != 1:
                raise BookingError(
                    f"Seat {seat['seat_number']} was just taken, choose another", 409
                )
        conn.execute(
            """INSERT INTO bookings (booking_ref, passenger_id, flight_id,
                   created_at, expires_at, status, total_amount, passenger_name)
               VALUES (?,?,?,?,?, 'PENDING', ?, ?)""",
            (booking_ref, passenger["passenger_id"], flight_id,
             created_at.isoformat(), expires_at.isoformat(), priced["total"],
             passenger_name or user["full_name"]),
        )
        conn.executemany(
            "INSERT INTO booking_seats (booking_ref, flight_id, seat_id, price)"
            " VALUES (?,?,?,?)",
            [(booking_ref, flight_id, s["seat_id"], s["price"]) for s in priced["seats"]],
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise

    return {
        "booking_ref": booking_ref,
        "status": "PENDING",
        "flight_number": flight["flight_number"],
        "departure_time": flight["departure_time"],
        "seat_numbers": [s["seat_number"] for s in priced["seats"]],
        "amount": priced,
        "expires_at": expires_at.isoformat(),
        "hold_minutes": HOLD_MINUTES,
    }


def pay_booking(conn, user, booking_ref: str, card_number: str, card_holder: str,
                method: str = "CARD"):
    release_expired_holds(conn)
    booking = _booking_for_user(conn, user, booking_ref)
    if booking["status"] != "PENDING":
        raise BookingError(f"Booking is {booking['status']}, it cannot be paid", 409)
    if parse_dt(booking["expires_at"]) < utcnow():
        raise BookingError("The 15 minute hold has expired", 409)

    card_digits = "".join(ch for ch in card_number if ch.isdigit())
    approved = not card_digits.endswith("0000")

    payment_id = conn.execute(
        """INSERT INTO payments (booking_ref, amount, method, card_last4,
               status, transaction_ref, paid_at)
           VALUES (?,?,?,?,?,?,?)""",
        (booking_ref, booking["total_amount"], method, card_digits[-4:],
         "PAID" if approved else "FAILED",
         "TXN" + secrets.token_hex(4).upper() if approved else None,
         utcnow().isoformat() if approved else None),
    ).lastrowid

    if not approved:
        _release_seats(conn, booking)
        conn.execute(
            "UPDATE bookings SET status = 'CANCELLED' WHERE booking_ref = ?",
            (booking_ref,),
        )
        raise BookingError("Payment declined by the gateway, seats released", 402)

    conn.execute(
        "UPDATE bookings SET status = 'CONFIRMED' WHERE booking_ref = ?",
        (booking_ref,),
    )
    name = booking["passenger_name"]
    tickets = []
    for index, seat in enumerate(_booking_seats(conn, booking_ref), start=1):
        ticket_no = f"TKT-{booking_ref}-{index:02d}"
        conn.execute(
            "INSERT INTO tickets (ticket_no, booking_ref, seat_id, passenger_name,"
            " issued_at) VALUES (?,?,?,?,?)",
            (ticket_no, booking_ref, seat["seat_id"], name, utcnow().isoformat()),
        )
        tickets.append({"ticket_no": ticket_no, "seat_number": seat["seat_number"]})

    return {
        "booking_ref": booking_ref,
        "status": "CONFIRMED",
        "payment_id": payment_id,
        "amount_paid": booking["total_amount"],
        "currency": "EGP",
        "tickets": tickets,
    }


def cancel_booking(conn, user, booking_ref: str, reason=None):
    release_expired_holds(conn)
    booking = _booking_for_user(conn, user, booking_ref)
    if booking["status"] in ("CANCELLED", "EXPIRED", "COMPLETED"):
        raise BookingError(f"Booking is already {booking['status']}", 409)

    refund_amount = 0.0
    refund_status = None
    if booking["status"] == "CONFIRMED":
        payment = conn.execute(
            "SELECT * FROM payments WHERE booking_ref = ? AND status = 'PAID'"
            " ORDER BY payment_id DESC LIMIT 1",
            (booking_ref,),
        ).fetchone()
        if payment is not None:
            share = refund_share(booking["departure_time"])
            refund_amount = round(payment["amount"] * share, 2)
            if refund_amount > 0:
                conn.execute(
                    """INSERT INTO refunds (payment_id, booking_ref, amount, reason,
                           status, requested_at) VALUES (?,?,?,?, 'PENDING', ?)""",
                    (payment["payment_id"], booking_ref, refund_amount,
                     reason or "Passenger cancelled", utcnow().isoformat()),
                )
                refund_status = "PENDING"

    _release_seats(conn, booking)
    conn.execute(
        "UPDATE bookings SET status = 'CANCELLED' WHERE booking_ref = ?",
        (booking_ref,),
    )
    return {
        "booking_ref": booking_ref,
        "status": "CANCELLED",
        "refund_amount": refund_amount,
        "refund_status": refund_status,
        "currency": "EGP",
    }


def refund_share(departure_time: str) -> float:
    """90% back when cancelling 72h+ before departure, 50% within 72h, 0% within 24h."""
    hours_left = (parse_dt(departure_time) - utcnow()).total_seconds() / 3600
    for minimum_hours, share in REFUND_RULES:
        if hours_left >= minimum_hours:
            return share
    return 0.0


def approve_refund(conn, refund_id: int):
    refund = conn.execute(
        "SELECT * FROM refunds WHERE refund_id = ?", (refund_id,)
    ).fetchone()
    if refund is None:
        raise BookingError("Refund not found", 404)
    if refund["status"] != "PENDING":
        raise BookingError(f"Refund is already {refund['status']}", 409)
    conn.execute(
        "UPDATE refunds SET status = 'APPROVED', processed_at = ? WHERE refund_id = ?",
        (utcnow().isoformat(), refund_id),
    )
    conn.execute(
        "UPDATE payments SET status = 'REFUNDED' WHERE payment_id = ?",
        (refund["payment_id"],),
    )
    return {"refund_id": refund_id, "status": "APPROVED", "amount": refund["amount"]}


def _booking_for_user(conn, user, booking_ref: str):
    booking = conn.execute(
        """SELECT b.*, f.departure_time, f.flight_number, u.full_name,
                  f.origin_code, f.dest_code,
                  o.city AS origin_city, d.city AS dest_city
           FROM bookings b
           JOIN passengers p ON p.passenger_id = b.passenger_id
           JOIN users u ON u.user_id = p.user_id
           JOIN flights f ON f.flight_id = b.flight_id
           JOIN airports o ON o.airport_code = f.origin_code
           JOIN airports d ON d.airport_code = f.dest_code
           WHERE b.booking_ref = ? AND p.user_id = ?""",
        (booking_ref, user["user_id"]),
    ).fetchone()
    if booking is None:
        raise BookingError("Booking not found for this account", 404)
    return booking


def _booking_seats(conn, booking_ref: str):
    return conn.execute(
        """SELECT bs.seat_id, bs.price, s.seat_number, s.seat_class
           FROM booking_seats bs JOIN seats s ON s.seat_id = bs.seat_id
           WHERE bs.booking_ref = ? ORDER BY s.seat_number""",
        (booking_ref,),
    ).fetchall()


def _release_seats(conn, booking):
    conn.execute(
        "UPDATE flight_seats SET is_available = 1"
        " WHERE flight_id = ? AND seat_id IN"
        " (SELECT seat_id FROM booking_seats WHERE booking_ref = ?)",
        (booking["flight_id"], booking["booking_ref"]),
    )
