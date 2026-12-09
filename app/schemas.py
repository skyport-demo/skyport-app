"""Request/response bodies (Pydantic models)."""
from typing import List, Optional

from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    full_name: str = Field(min_length=3, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)
    passport_no: Optional[str] = None
    phone: Optional[str] = None
    date_of_birth: Optional[str] = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class BookingRequest(BaseModel):
    flight_id: int
    seat_ids: List[int] = Field(min_length=1, max_length=9)
    passenger_name: Optional[str] = None


class PaymentRequest(BaseModel):
    card_number: str = Field(min_length=12, max_length=19)
    card_holder: str = Field(min_length=2, max_length=80)
    method: str = "CARD"


class CancelRequest(BaseModel):
    reason: Optional[str] = None


class FlightRequest(BaseModel):
    flight_number: str
    origin_code: str
    dest_code: str
    aircraft_id: int
    departure_time: str
    arrival_time: str
    base_fare: float
