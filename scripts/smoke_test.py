"""End-to-end check of the API against a running server.

Start the server first:  uvicorn app.main:app
Then run:                python scripts/smoke_test.py
"""
import json
import sys
import time
from datetime import datetime, timedelta, timezone
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8000"
failures = []


def call(method, path, body=None, token=None, expect=200):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            payload = json.loads(resp.read() or b"{}")
            code = resp.status
    except urllib.error.HTTPError as err:
        payload = json.loads(err.read() or b"{}")
        code = err.code
    ok = code == expect
    print(f"{'PASS' if ok else 'FAIL'}  {method:5} {path:42} -> {code}")
    if not ok:
        failures.append(f"{method} {path}: expected {expect}, got {code}: {payload}")
        print("      ", payload)
    return payload


def main():
    call("GET", "/health")

    stamp = int(time.time())
    email = f"kareem{stamp}@example.com"
    call("POST", "/auth/register", {
        "full_name": "Kareem Amin", "email": email, "password": "Test@12345",
        "passport_no": "A12345678", "phone": "+201129695359",
    }, expect=201)
    login = call("POST", "/auth/login", {"email": email, "password": "Test@12345"})
    token = login["token"]

    flights = call("GET", "/flights?origin=CAI&destination=DXB")
    assert flights["count"] > 0, "no demo flights found"
    # pick a flight more than 4 days out so the cancellation refund rule (90%)
    # is exercised instead of the 0% rule for flights inside 24 hours
    horizon = datetime.now(timezone.utc) + timedelta(days=4)
    flight = next(f for f in flights["flights"]
                  if datetime.fromisoformat(f["departure_time"]) > horizon)
    print(f"      picked {flight['flight_number']} {flight['origin']['code']}->"
          f"{flight['destination']['code']} {flight['departure_time']} "
          f"{flight['price_per_seat']} EGP/seat, {flight['seats_left']} left")

    seats = call("GET", f"/flights/{flight['flight_id']}/seats")["seats"]
    economy = [s for s in seats if s["seat_class"] == "ECONOMY" and s["is_available"]]
    chosen = [economy[0]["seat_id"], economy[1]["seat_id"]]
    numbers = [economy[0]["seat_number"], economy[1]["seat_number"]]

    booking = call("POST", "/bookings", {
        "flight_id": flight["flight_id"], "seat_ids": chosen,
    }, token=token, expect=201)
    ref = booking["booking_ref"]
    print(f"      booking {ref} for seats {numbers}, total {booking['amount']['total']} EGP")

    # a second passenger must not be able to take the same seats
    email2 = f"other{stamp}@example.com"
    call("POST", "/auth/register", {
        "full_name": "Other Passenger", "email": email2, "password": "Test@12345",
    }, expect=201)
    token2 = call("POST", "/auth/login", {"email": email2, "password": "Test@12345"})["token"]
    call("POST", "/bookings", {"flight_id": flight["flight_id"], "seat_ids": chosen},
         token=token2, expect=409)

    # a declined card releases the seats again
    call("POST", f"/bookings/{ref}/pay", {
        "card_number": "4000000000000000", "card_holder": "Kareem Amin",
    }, token=token, expect=402)

    # book again and pay with a good card
    booking = call("POST", "/bookings", {
        "flight_id": flight["flight_id"], "seat_ids": chosen,
    }, token=token, expect=201)
    ref = booking["booking_ref"]
    paid = call("POST", f"/bookings/{ref}/pay", {
        "card_number": "4111111111111111", "card_holder": "Kareem Amin",
    }, token=token)
    print(f"      paid {paid['amount_paid']} EGP, tickets: {paid['tickets']}")

    call("GET", "/bookings", token=token)
    cancel = call("POST", f"/bookings/{ref}/cancel", {"reason": "change of plan"},
                  token=token)
    print(f"      cancelled, refund {cancel['refund_amount']} EGP ({cancel['refund_status']})")

    admin = call("POST", "/auth/login",
                 {"email": "admin@skyport.com", "password": "Admin@123"})["token"]
    refunds = call("GET", "/admin/refunds", token=admin)
    pending = [r for r in refunds if r["status"] == "PENDING"]
    if pending:
        call("POST", f"/admin/refunds/{pending[0]['refund_id']}/approve", token=admin)
    report = call("GET", "/admin/reports/sales", token=admin)
    print("      sales report:", json.dumps(report, ensure_ascii=False)[:220])

    print()
    if failures:
        print(f"{len(failures)} check(s) failed")
        for f in failures:
            print(" -", f)
        sys.exit(1)
    print("All checks passed.")


if __name__ == "__main__":
    main()
