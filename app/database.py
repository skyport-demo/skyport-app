"""SQLite connection, schema and demo data.

One file keeps the database layer in one place: the schema mirrors the ER
diagram (Figure 3) and the demo data lets the API be tested without any
external service.
"""
import os
import random
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = os.environ.get("SKYPORT_DB", str(BASE_DIR / "skyport.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    user_id       INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name     TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'PASSENGER',
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS passengers (
    passenger_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
    passport_no  TEXT,
    phone        TEXT,
    date_of_birth TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS airports (
    airport_code TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    city         TEXT NOT NULL,
    country      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS aircraft (
    aircraft_id INTEGER PRIMARY KEY AUTOINCREMENT,
    model       TEXT NOT NULL,
    total_seats INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS seats (
    seat_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    aircraft_id INTEGER NOT NULL REFERENCES aircraft(aircraft_id),
    seat_number TEXT NOT NULL,
    seat_class  TEXT NOT NULL,
    UNIQUE (aircraft_id, seat_number)
);

CREATE TABLE IF NOT EXISTS flights (
    flight_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    flight_number  TEXT NOT NULL UNIQUE,
    origin_code    TEXT NOT NULL REFERENCES airports(airport_code),
    dest_code      TEXT NOT NULL REFERENCES airports(airport_code),
    aircraft_id    INTEGER NOT NULL REFERENCES aircraft(aircraft_id),
    departure_time TEXT NOT NULL,
    arrival_time   TEXT NOT NULL,
    base_fare      REAL NOT NULL,
    status         TEXT NOT NULL DEFAULT 'SCHEDULED'
);

CREATE TABLE IF NOT EXISTS fare_classes (
    fare_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    flight_id   INTEGER NOT NULL REFERENCES flights(flight_id) ON DELETE CASCADE,
    seat_class  TEXT NOT NULL,
    multiplier  REAL NOT NULL,
    baggage_kg  INTEGER NOT NULL,
    UNIQUE (flight_id, seat_class)
);

CREATE TABLE IF NOT EXISTS flight_seats (
    flight_id    INTEGER NOT NULL REFERENCES flights(flight_id) ON DELETE CASCADE,
    seat_id      INTEGER NOT NULL REFERENCES seats(seat_id),
    is_available INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (flight_id, seat_id)
);

CREATE TABLE IF NOT EXISTS bookings (
    booking_ref  TEXT PRIMARY KEY,
    passenger_id INTEGER NOT NULL REFERENCES passengers(passenger_id),
    flight_id    INTEGER NOT NULL REFERENCES flights(flight_id),
    created_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    status       TEXT NOT NULL,
    total_amount REAL NOT NULL,
    passenger_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS booking_seats (
    booking_ref TEXT NOT NULL REFERENCES bookings(booking_ref) ON DELETE CASCADE,
    flight_id   INTEGER NOT NULL,
    seat_id     INTEGER NOT NULL REFERENCES seats(seat_id),
    price       REAL NOT NULL,
    PRIMARY KEY (booking_ref, seat_id)
);

CREATE TABLE IF NOT EXISTS tickets (
    ticket_no      TEXT PRIMARY KEY,
    booking_ref    TEXT NOT NULL REFERENCES bookings(booking_ref) ON DELETE CASCADE,
    seat_id        INTEGER NOT NULL REFERENCES seats(seat_id),
    passenger_name TEXT NOT NULL,
    issued_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
    payment_id      INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_ref     TEXT NOT NULL REFERENCES bookings(booking_ref),
    amount          REAL NOT NULL,
    method          TEXT NOT NULL,
    card_last4      TEXT,
    status          TEXT NOT NULL,
    transaction_ref TEXT,
    paid_at         TEXT
);

CREATE TABLE IF NOT EXISTS refunds (
    refund_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    payment_id   INTEGER NOT NULL REFERENCES payments(payment_id),
    booking_ref  TEXT NOT NULL REFERENCES bookings(booking_ref),
    amount       REAL NOT NULL,
    reason       TEXT,
    status       TEXT NOT NULL,
    requested_at TEXT NOT NULL,
    processed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_flights_departure ON flights(departure_time);
CREATE INDEX IF NOT EXISTS idx_bookings_passenger ON bookings(passenger_id);
CREATE INDEX IF NOT EXISTS idx_flight_seats_flight ON flight_seats(flight_id);
"""

AIRPORTS = [
    ("CAI", "Cairo International", "Cairo", "Egypt"),
    ("HBE", "Borg El Arab International", "Alexandria", "Egypt"),
    ("DXB", "Dubai International", "Dubai", "United Arab Emirates"),
    ("JED", "King Abdulaziz International", "Jeddah", "Saudi Arabia"),
    ("RUH", "King Khalid International", "Riyadh", "Saudi Arabia"),
    ("IST", "Istanbul Airport", "Istanbul", "Turkey"),
    ("LHR", "Heathrow", "London", "United Kingdom"),
    ("CDG", "Charles de Gaulle", "Paris", "France"),
]

# route -> (base fare in EGP, duration in minutes)
ROUTES = {
    ("CAI", "DXB"): (5400, 220),
    ("DXB", "CAI"): (5400, 230),
    ("CAI", "JED"): (6100, 130),
    ("JED", "CAI"): (6100, 140),
    ("CAI", "RUH"): (6800, 165),
    ("CAI", "IST"): (7900, 155),
    ("CAI", "LHR"): (12400, 320),
    ("CAI", "CDG"): (11800, 300),
    ("HBE", "CAI"): (2100, 65),
    ("CAI", "HBE"): (2100, 65),
}

FARE_CLASSES = [("ECONOMY", 1.0, 23), ("BUSINESS", 1.9, 32), ("FIRST", 3.2, 40)]


def connect():
    """Open a connection with row access by column name."""
    # check_same_thread=False: FastAPI may close the connection on a different
    # worker thread than the one that opened it. Each request gets its own
    # connection, so no two threads ever share one at the same time.
    conn = sqlite3.connect(
        DB_PATH, isolation_level=None, timeout=10, check_same_thread=False
    )
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def _seat_plan(aircraft_id, rows=30):
    """Build a 6-abreast seat plan: rows 1-2 FIRST, 3-6 BUSINESS, rest ECONOMY."""
    seats = []
    for row in range(1, rows + 1):
        if row <= 2:
            seat_class = "FIRST"
        elif row <= 6:
            seat_class = "BUSINESS"
        else:
            seat_class = "ECONOMY"
        for letter in "ABCDEF":
            seats.append((aircraft_id, f"{row}{letter}", seat_class))
    return seats


def init_db():
    """Create the schema and load demo data the first time the app runs."""
    conn = connect()
    try:
        conn.executescript(SCHEMA)
        if conn.execute("SELECT COUNT(*) AS n FROM airports").fetchone()["n"] == 0:
            _seed(conn)
    finally:
        conn.close()


def _seed(conn):
    from .security import hash_password

    conn.execute("BEGIN IMMEDIATE")
    conn.executemany(
        "INSERT INTO airports (airport_code, name, city, country) VALUES (?,?,?,?)",
        AIRPORTS,
    )

    aircraft_ids = []
    for model in ("Airbus A320", "Boeing 737-800"):
        cur = conn.execute(
            "INSERT INTO aircraft (model, total_seats) VALUES (?,?)", (model, 180)
        )
        aircraft_id = cur.lastrowid
        aircraft_ids.append(aircraft_id)
        conn.executemany(
            "INSERT INTO seats (aircraft_id, seat_number, seat_class) VALUES (?,?,?)",
            _seat_plan(aircraft_id),
        )

    now = datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=2)))
    flight_counter = 100
    for day in range(1, 11):
        date = (now + timedelta(days=day)).date()
        for (origin, dest), (base_fare, minutes) in ROUTES.items():
            for hour, minute in ((8, 30), (19, 15)):
                flight_counter += 1
                departure = datetime(
                    date.year, date.month, date.day, hour, minute,
                    tzinfo=timezone(timedelta(hours=2)),
                )
                arrival = departure + timedelta(minutes=minutes)
                aircraft_id = random.choice(aircraft_ids)
                number = f"SP{flight_counter}"
                cur = conn.execute(
                    """INSERT INTO flights
                       (flight_number, origin_code, dest_code, aircraft_id,
                        departure_time, arrival_time, base_fare, status)
                       VALUES (?,?,?,?,?,?,?, 'SCHEDULED')""",
                    (number, origin, dest, aircraft_id,
                     departure.isoformat(), arrival.isoformat(), float(base_fare)),
                )
                flight_id = cur.lastrowid
                conn.executemany(
                    "INSERT INTO fare_classes (flight_id, seat_class, multiplier, baggage_kg)"
                    " VALUES (?,?,?,?)",
                    [(flight_id, c, m, b) for c, m, b in FARE_CLASSES],
                )
                seat_ids = [
                    r["seat_id"]
                    for r in conn.execute(
                        "SELECT seat_id FROM seats WHERE aircraft_id = ?", (aircraft_id,)
                    )
                ]
                conn.executemany(
                    "INSERT INTO flight_seats (flight_id, seat_id, is_available) VALUES (?,?,1)",
                    [(flight_id, sid) for sid in seat_ids],
                )

    # one admin account for the back office endpoints
    conn.execute(
        "INSERT INTO users (email, password_hash, full_name, role, created_at)"
        " VALUES (?,?,?,?,?)",
        ("admin@skyport.com", hash_password("Admin@123"), "SkyPort Admin", "ADMIN",
         datetime.now(timezone.utc).isoformat()),
    )
    # demo passenger so the web app can be shown without registering
    cur = conn.execute(
        "INSERT INTO users (email, password_hash, full_name, role, created_at)"
        " VALUES (?,?,?,?,?)",
        ("kareem@skyport.com", hash_password("Test@12345"), "Kareem Amin", "PASSENGER",
         datetime.now(timezone.utc).isoformat()),
    )
    conn.execute(
        "INSERT INTO passengers (user_id, passport_no, phone, date_of_birth)"
        " VALUES (?,?,?,?)",
        (cur.lastrowid, "A12345678", "+20 100 000 0000", "2000-01-01"),
    )
    conn.execute("COMMIT")
