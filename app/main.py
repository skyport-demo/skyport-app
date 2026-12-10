"""SkyPort flight booking API.

Run it with:  uvicorn app.main:app --reload
Then open:    http://127.0.0.1:8000/docs   (interactive API documentation)
"""
from typing import Optional

from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from . import database, services
from .schemas import (
    BookingRequest,
    CancelRequest,
    FlightRequest,
    LoginRequest,
    PaymentRequest,
    RegisterRequest,
)
from .security import hash_password, new_token, verify_password

app = FastAPI(
    title="SkyPort Flight Booking API",
    description="Backend for the Software Engineering project: search flights, "
                "book seats, pay, cancel and refund.",
    version="1.0.0",
)

bearer = HTTPBearer(auto_error=False)
WEB_DIR = Path(__file__).resolve().parent.parent / "web"


@app.on_event("startup")
def startup() -> None:
    database.init_db()


@app.exception_handler(services.BookingError)
def booking_error_handler(request: Request, exc: services.BookingError):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})


# --------------------------------------------------------------------------- #
# dependencies
# --------------------------------------------------------------------------- #
def get_db():
    conn = database.connect()
    try:
        yield conn
    finally:
        conn.close()


def current_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    conn=Depends(get_db),
):
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token")
    row = conn.execute(
        "SELECT u.* FROM sessions s JOIN users u ON u.user_id = s.user_id"
        " WHERE s.token = ?",
        (creds.credentials,),
    ).fetchone()
    if row is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
    return row


def require_admin(user=Depends(current_user)):
    if user["role"] != "ADMIN":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Admin role required")
    return user


# --------------------------------------------------------------------------- #
# public endpoints
# --------------------------------------------------------------------------- #
@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/app/")


@app.get("/api", tags=["meta"])
def api_info():
    return {
        "name": "SkyPort Flight Booking API",
        "version": "1.0.0",
        "docs": "/docs",
        "health": "/health",
        "web_app": "/app/",
    }


@app.get("/health", tags=["meta"])
def health(conn=Depends(get_db)):
    flights = conn.execute("SELECT COUNT(*) AS n FROM flights").fetchone()["n"]
    return {"status": "ok", "flights": flights}


@app.post("/auth/register", status_code=201, tags=["auth"])
def register(payload: RegisterRequest, conn=Depends(get_db)):
    exists = conn.execute(
        "SELECT 1 FROM users WHERE email = ?", (payload.email.lower(),)
    ).fetchone()
    if exists:
        raise HTTPException(409, "This email is already registered")

    user_id = conn.execute(
        "INSERT INTO users (email, password_hash, full_name, role, created_at)"
        " VALUES (?,?,?, 'PASSENGER', ?)",
        (payload.email.lower(), hash_password(payload.password),
         payload.full_name, services.utcnow().isoformat()),
    ).lastrowid
    conn.execute(
        "INSERT INTO passengers (user_id, passport_no, phone, date_of_birth)"
        " VALUES (?,?,?,?)",
        (user_id, payload.passport_no, payload.phone, payload.date_of_birth),
    )
    return {"user_id": user_id, "email": payload.email.lower(), "role": "PASSENGER"}


@app.post("/auth/login", tags=["auth"])
def login(payload: LoginRequest, conn=Depends(get_db)):
    user = conn.execute(
        "SELECT * FROM users WHERE email = ?", (payload.email.lower(),)
    ).fetchone()
    if user is None or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(401, "Wrong email or password")
    token = new_token()
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)",
        (token, user["user_id"], services.utcnow().isoformat()),
    )
    passenger = conn.execute(
        "SELECT passport_no, phone FROM passengers WHERE user_id = ?",
        (user["user_id"],),
    ).fetchone()
    return {
        "token": token,
        "user": {"user_id": user["user_id"], "full_name": user["full_name"],
                 "email": user["email"], "role": user["role"],
                 "passport_no": passenger["passport_no"] if passenger else None,
                 "phone": passenger["phone"] if passenger else None},
    }


@app.get("/airports", tags=["flights"])
def list_airports(conn=Depends(get_db)):
    rows = conn.execute("SELECT * FROM airports ORDER BY city").fetchall()
    return [dict(row) for row in rows]


@app.get("/aircraft", tags=["flights"])
def list_aircraft(conn=Depends(get_db)):
    rows = conn.execute("SELECT * FROM aircraft ORDER BY aircraft_id").fetchall()
    return [dict(row) for row in rows]


@app.get("/flights", tags=["flights"])
def search_flights(
    origin: Optional[str] = Query(None, description="IATA code, e.g. CAI"),
    destination: Optional[str] = Query(None, description="IATA code, e.g. DXB"),
    date: Optional[str] = Query(None, description="YYYY-MM-DD"),
    seat_class: str = Query("ECONOMY", pattern="^(ECONOMY|BUSINESS|FIRST)$"),
    conn=Depends(get_db),
):
    services.release_expired_holds(conn)
    sql = """
        SELECT f.*, o.city AS origin_city, o.name AS origin_name,
               d.city AS dest_city, d.name AS dest_name,
               fc.multiplier, fc.baggage_kg
        FROM flights f
        JOIN airports o ON o.airport_code = f.origin_code
        JOIN airports d ON d.airport_code = f.dest_code
        JOIN fare_classes fc ON fc.flight_id = f.flight_id AND fc.seat_class = ?
        WHERE f.status = 'SCHEDULED'
    """
    params = [seat_class]
    if origin:
        sql += " AND f.origin_code = ?"
        params.append(origin.upper())
    if destination:
        sql += " AND f.dest_code = ?"
        params.append(destination.upper())
    if date:
        sql += " AND substr(f.departure_time, 1, 10) = ?"
        params.append(date)
    sql += " ORDER BY f.departure_time LIMIT 400"

    # departure times keep the offset they were stored with, so compare the
    # parsed datetimes rather than the raw strings
    now = services.utcnow()
    flights = []
    for row in conn.execute(sql, params).fetchall():
        if services.parse_dt(row["departure_time"]) <= now:
            continue
        flights.append(_flight_dict(conn, row, seat_class))
        if len(flights) == 100:
            break
    return {"count": len(flights), "seat_class": seat_class, "flights": flights}


@app.get("/flights/{flight_id}", tags=["flights"])
def get_flight(flight_id: int, seat_class: str = "ECONOMY", conn=Depends(get_db)):
    row = conn.execute(
        """SELECT f.*, o.city AS origin_city, o.name AS origin_name,
                  d.city AS dest_city, d.name AS dest_name,
                  fc.multiplier, fc.baggage_kg
           FROM flights f
           JOIN airports o ON o.airport_code = f.origin_code
           JOIN airports d ON d.airport_code = f.dest_code
           JOIN fare_classes fc ON fc.flight_id = f.flight_id AND fc.seat_class = ?
           WHERE f.flight_id = ?""",
        (seat_class, flight_id),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "Flight not found")
    data = _flight_dict(conn, row, seat_class)
    data["fares"] = [
        dict(r) for r in conn.execute(
            "SELECT seat_class, multiplier, baggage_kg FROM fare_classes"
            " WHERE flight_id = ? ORDER BY multiplier", (flight_id,)
        )
    ]
    return data


@app.get("/flights/{flight_id}/seats", tags=["flights"])
def seat_map(flight_id: int, conn=Depends(get_db)):
    services.release_expired_holds(conn)
    rows = conn.execute(
        """SELECT s.seat_id, s.seat_number, s.seat_class, fs.is_available
           FROM flight_seats fs JOIN seats s ON s.seat_id = fs.seat_id
           WHERE fs.flight_id = ? ORDER BY s.seat_id""",
        (flight_id,),
    ).fetchall()
    if not rows:
        raise HTTPException(404, "Flight not found")
    return {"flight_id": flight_id, "seats": [dict(r) for r in rows]}


# --------------------------------------------------------------------------- #
# passenger endpoints (login required)
# --------------------------------------------------------------------------- #
@app.post("/bookings", status_code=201, tags=["bookings"])
def create_booking(payload: BookingRequest, user=Depends(current_user),
                   conn=Depends(get_db)):
    return services.create_booking(
        conn, user, payload.flight_id, payload.seat_ids, payload.passenger_name
    )


@app.get("/bookings", tags=["bookings"])
def my_bookings(user=Depends(current_user), conn=Depends(get_db)):
    services.release_expired_holds(conn)
    rows = conn.execute(
        """SELECT b.*, f.flight_number, f.departure_time, f.arrival_time,
                  f.origin_code, f.dest_code,
                  o.city AS origin_city, d.city AS dest_city
           FROM bookings b
           JOIN passengers p ON p.passenger_id = b.passenger_id
           JOIN flights f ON f.flight_id = b.flight_id
           JOIN airports o ON o.airport_code = f.origin_code
           JOIN airports d ON d.airport_code = f.dest_code
           WHERE p.user_id = ?
           ORDER BY b.created_at DESC""",
        (user["user_id"],),
    ).fetchall()
    return [_booking_dict(conn, row) for row in rows]


@app.get("/bookings/{booking_ref}", tags=["bookings"])
def get_booking(booking_ref: str, user=Depends(current_user), conn=Depends(get_db)):
    services.release_expired_holds(conn)
    booking = services._booking_for_user(conn, user, booking_ref.upper())
    return _booking_dict(conn, booking)


@app.post("/bookings/{booking_ref}/pay", tags=["bookings"])
def pay(booking_ref: str, payload: PaymentRequest, user=Depends(current_user),
        conn=Depends(get_db)):
    return services.pay_booking(
        conn, user, booking_ref.upper(), payload.card_number,
        payload.card_holder, payload.method,
    )


@app.post("/bookings/{booking_ref}/cancel", tags=["bookings"])
def cancel(booking_ref: str, payload: Optional[CancelRequest] = None,
           user=Depends(current_user), conn=Depends(get_db)):
    reason = payload.reason if payload else None
    return services.cancel_booking(conn, user, booking_ref.upper(), reason)


# --------------------------------------------------------------------------- #
# admin endpoints
# --------------------------------------------------------------------------- #
@app.get("/admin/bookings", tags=["admin"])
def all_bookings(user=Depends(require_admin), conn=Depends(get_db)):
    services.release_expired_holds(conn)
    rows = conn.execute(
        """SELECT b.*, f.flight_number, f.departure_time, u.full_name, u.email
           FROM bookings b
           JOIN flights f ON f.flight_id = b.flight_id
           JOIN passengers p ON p.passenger_id = b.passenger_id
           JOIN users u ON u.user_id = p.user_id
           ORDER BY b.created_at DESC LIMIT 200"""
    ).fetchall()
    return [dict(row) for row in rows]


@app.get("/admin/refunds", tags=["admin"])
def list_refunds(user=Depends(require_admin), conn=Depends(get_db)):
    rows = conn.execute(
        "SELECT * FROM refunds ORDER BY requested_at DESC"
    ).fetchall()
    return [dict(row) for row in rows]


@app.post("/admin/refunds/{refund_id}/approve", tags=["admin"])
def approve_refund(refund_id: int, user=Depends(require_admin), conn=Depends(get_db)):
    return services.approve_refund(conn, refund_id)


@app.get("/admin/reports/sales", tags=["admin"])
def sales_report(user=Depends(require_admin), conn=Depends(get_db)):
    totals = conn.execute(
        """SELECT COUNT(*) AS payments, COALESCE(SUM(amount), 0) AS revenue
           FROM payments WHERE status IN ('PAID', 'REFUNDED')"""
    ).fetchone()
    refunded = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) AS refunded FROM refunds"
        " WHERE status = 'APPROVED'"
    ).fetchone()["refunded"]
    by_route = conn.execute(
        """SELECT f.origin_code || '-' || f.dest_code AS route,
                  COUNT(*) AS bookings, COALESCE(SUM(p.amount), 0) AS revenue
           FROM payments p
           JOIN bookings b ON b.booking_ref = p.booking_ref
           JOIN flights f ON f.flight_id = b.flight_id
           WHERE p.status IN ('PAID', 'REFUNDED')
           GROUP BY route ORDER BY revenue DESC"""
    ).fetchall()
    return {
        "currency": "EGP",
        "payments": totals["payments"],
        "gross_revenue": round(totals["revenue"], 2),
        "refunded": round(refunded, 2),
        "net_revenue": round(totals["revenue"] - refunded, 2),
        "by_route": [dict(row) for row in by_route],
    }


@app.post("/admin/flights", status_code=201, tags=["admin"])
def add_flight(payload: FlightRequest, user=Depends(require_admin),
               conn=Depends(get_db)):
    aircraft = conn.execute(
        "SELECT * FROM aircraft WHERE aircraft_id = ?", (payload.aircraft_id,)
    ).fetchone()
    if aircraft is None:
        raise HTTPException(404, "Aircraft not found")
    services.parse_dt(payload.departure_time)  # raises if the format is wrong
    services.parse_dt(payload.arrival_time)
    flight_id = conn.execute(
        """INSERT INTO flights (flight_number, origin_code, dest_code, aircraft_id,
               departure_time, arrival_time, base_fare, status)
           VALUES (?,?,?,?,?,?,?, 'SCHEDULED')""",
        (payload.flight_number, payload.origin_code.upper(),
         payload.dest_code.upper(), payload.aircraft_id,
         payload.departure_time, payload.arrival_time, payload.base_fare),
    ).lastrowid
    conn.executemany(
        "INSERT INTO fare_classes (flight_id, seat_class, multiplier, baggage_kg)"
        " VALUES (?,?,?,?)",
        [(flight_id, c, m, b) for c, m, b in database.FARE_CLASSES],
    )
    conn.execute(
        """INSERT INTO flight_seats (flight_id, seat_id, is_available)
           SELECT ?, seat_id, 1 FROM seats WHERE aircraft_id = ?""",
        (flight_id, payload.aircraft_id),
    )
    return {"flight_id": flight_id, "flight_number": payload.flight_number}


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def _flight_dict(conn, row, seat_class):
    seats_left = conn.execute(
        """SELECT COUNT(*) AS n FROM flight_seats fs
           JOIN seats s ON s.seat_id = fs.seat_id
           WHERE fs.flight_id = ? AND fs.is_available = 1 AND s.seat_class = ?""",
        (row["flight_id"], seat_class),
    ).fetchone()["n"]
    departure = services.parse_dt(row["departure_time"])
    arrival = services.parse_dt(row["arrival_time"])
    return {
        "flight_id": row["flight_id"],
        "flight_number": row["flight_number"],
        "airline": "SkyPort",
        "origin": {"code": row["origin_code"], "city": row["origin_city"],
                   "airport": row["origin_name"]},
        "destination": {"code": row["dest_code"], "city": row["dest_city"],
                        "airport": row["dest_name"]},
        "departure_time": row["departure_time"],
        "arrival_time": row["arrival_time"],
        "duration_minutes": int((arrival - departure).total_seconds() // 60),
        "seat_class": seat_class,
        "price_per_seat": round(row["base_fare"] * row["multiplier"], 2),
        "baggage_kg": row["baggage_kg"],
        "seats_left": seats_left,
        "status": row["status"],
    }


def _booking_dict(conn, row):
    seats = services._booking_seats(conn, row["booking_ref"])
    tickets = conn.execute(
        "SELECT ticket_no, issued_at FROM tickets WHERE booking_ref = ?",
        (row["booking_ref"],),
    ).fetchall()
    keys = row.keys()
    return {
        "booking_ref": row["booking_ref"],
        "status": row["status"],
        "flight_number": row["flight_number"],
        "route": f"{row['origin_code']}-{row['dest_code']}" if "origin_code" in keys
                 else None,
        "origin_city": row["origin_city"] if "origin_city" in keys else None,
        "destination_city": row["dest_city"] if "dest_city" in keys else None,
        "departure_time": row["departure_time"],
        "created_at": row["created_at"],
        "expires_at": row["expires_at"],
        "total_amount": row["total_amount"],
        "passenger_name": row["passenger_name"] if "passenger_name" in keys else None,
        "currency": "EGP",
        "seats": [dict(seat) for seat in seats],
        "tickets": [dict(t) for t in tickets],
    }


# the web front end is a static single-page app served by the same server
class _FreshStaticFiles(StaticFiles):
    """Static files with revalidation headers so a cached browser picks up a new build."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
        return response


app.mount("/app", _FreshStaticFiles(directory=WEB_DIR, html=True), name="web")
