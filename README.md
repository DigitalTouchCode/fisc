# FiscGuy

[![Tests](https://github.com/digitaltouchcode/fisc/actions/workflows/tests.yml/badge.svg?branch=release)](https://github.com/digitaltouchcode/fisc/actions/workflows/tests.yml?query=branch%3Arelease)
[![PyPI version](https://img.shields.io/pypi/v/fiscguy.svg?v=1)](https://pypi.org/project/fiscguy/)
[![Downloads](https://static.pepy.tech/badge/fiscguy)](https://pepy.tech/project/fiscguy)
![Python](https://img.shields.io/badge/python-3.11%20|%203.12%20|%203.13-blue)
[![Code style: black](https://img.shields.io/badge/code%20style-black-000000.svg)](https://github.com/psf/black)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

A Django app for talking to ZIMRA's FDMS (Fiscal Device Management System) as a virtual fiscal device. It registers a device, opens and closes fiscal days, builds and signs receipts, submits them to FDMS, and keeps the resulting fiscal state in your own database.

It ships a REST API built on Django REST Framework, a set of service classes you can call from Python, and an optional server-rendered web UI for device and receipt administration.

FiscGuy works online only. Every receipt is submitted to FDMS at the time it is created. There is no offline queue.

## What is in the package

- REST endpoints for device status, ping, fiscal day open and close, receipts, taxes, configuration, certificate renewal and buyers
- Service classes that do the real work and do not depend on an HTTP request
- Models for devices, certificates, taxpayer configuration, taxes, fiscal days, fiscal counters, receipts, receipt lines, buyers and an audit log
- Receipt hashing and signing with the device private key, QR code and verification code generation
- Certificate handling: CSR generation, registration with ZIMRA, renewal, and manual import of a certificate and key
- Encryption at rest for the activation key and the certificate private key
- An optional web UI with login, permissions, password re-confirmation, throttling and an audit trail
- The `init_device` management command

## Requirements

- Python 3.11 or newer
- Django 4.2 or newer
- Django REST Framework 3.14 or newer
- Installed with the package: loguru, requests, cryptography, qrcode, Pillow, python-dotenv, pyOpenSSL

## Installation

```bash
pip install fiscguy
```

```python
INSTALLED_APPS = [
    "rest_framework",
    "fiscguy",
]

MEDIA_ROOT = BASE_DIR / "media"
MEDIA_URL = "/media/"
```

Receipt QR codes are saved as image files under `MEDIA_ROOT/Zimra_qr_codes/`, so `MEDIA_ROOT` must be set and writable.

```python
from django.urls import include, path

urlpatterns = [
    path("fiscguy/", include("fiscguy.urls")),
]
```

```bash
python manage.py migrate
python manage.py init_device
```

## Registering a device

There are three ways to register a device. All of them end with the device, its certificate, the taxpayer configuration and the tax table stored locally.

**init_device command.** Interactive. Asks for production or test, organisation name, device ID, activation key, model name, model version and serial number. It generates an RSA 2048 key and a CSR, registers the device with ZIMRA, stores the signed certificate and then fetches configuration and taxes.

**Web UI, API registration.** Same flow as `init_device`, from a form.

**Web UI, manual registration.** For when you already hold a certificate and key from ZIMRA. You paste or upload the certificate and private key (and optionally the CSR). FiscGuy validates the bundle against the device ID and stores it. No call is made to ZIMRA.

If a device ID is already registered for one environment and you register it for the other, all of that device's fiscal history (days, counters, receipts, certificate, configuration, taxes) is deleted. This requires explicit confirmation.

## Endpoints

| Method | Path | What it does |
|--------|------|--------------|
| POST | `open-day/` | Opens the next fiscal day, then re-syncs configuration and taxes |
| POST | `close-day/` | Builds counters, signs and submits the close request |
| GET | `get-status/` | Fetches status from FDMS and reconciles the local fiscal day |
| POST | `get-ping/` | Reports the device as online to FDMS |
| GET | `receipts/` | Lists receipts, cursor paginated |
| POST | `receipts/` | Creates and submits a receipt |
| GET | `receipts/<id>/` | Returns one receipt with its lines |
| GET | `configuration/` | Returns the stored taxpayer configuration |
| POST | `sync-config/` | Pulls configuration and taxes from FDMS |
| GET | `taxes/` | Lists the device's tax table |
| POST | `issue-certificate/` | Generates a new key and CSR and renews the certificate |
| any | `buyer/` | Create, read, update and delete buyers |

Receipt listing is cursor paginated, newest first. Default page size is 10, maximum 100, set with `?page_size=`.

## Submitting a receipt

```
POST /fiscguy/receipts/
```

```json
{
  "receipt_type": "fiscalinvoice",
  "currency": "USD",
  "total_amount": "115.00",
  "payment_terms": "Cash",
  "buyer": {
    "name": "Acme Pvt Ltd",
    "tin_number": "1234567890"
  },
  "lines": [
    {
      "product": "Consulting Service",
      "hs_code": "99001000",
      "tax_id": 517,
      "quantity": "1",
      "unit_price": "115.00",
      "line_total": "115.00",
      "tax_amount": "15.00"
    }
  ]
}
```

Call `GET taxes/` first and use the `tax_id` values it returns. ZIMRA assigns tax IDs per taxpayer, so do not hard code them.

A successful call returns `201` with the stored receipt, including `receipt_number`, `hash_value`, `signature`, `code` (the verification code), `zimra_inv_id`, and `qr_code_data` (a base64 PNG data URI).

### Validation rules

- `lines` is required and cannot be empty
- `total_amount` must equal the sum of the line totals
- `currency` is `USD` or `ZWG`
- `payment_terms` is one of `Cash`, `Card`, `MobileWallet`, `BankTransfer`, `Coupon`, `Credit`, `Other`
- `hs_code` is optional and must be 4 or 8 digits
- `buyer.tin_number` must be 10 characters. Buyers are matched by TIN and created if new
- Each `tax_id` must exist in the device's tax table

### Receipt types

**fiscalinvoice.** A normal sale.

**creditnote.** Requires `credit_note_reference` (the `receipt_number` of the original receipt) and `credit_note_reason`. The total cannot be positive. Positive unit prices and line totals are flipped to negative on save.

**debitnote.** Same reference and reason fields. `debit_note_reference` and `debit_note_reason` are accepted as aliases. The total cannot be negative.

The referenced receipt must exist. Credit and debit notes are sent to FDMS with the original receipt's FDMS ID.

### What FiscGuy decides for you

These are fixed by the library, not read from your payload:

- Prices are tax inclusive. Tax per line is calculated from the tax table percentage, not from the `tax_amount` you send. Exempt and zero rated lines carry no tax
- One payment is sent per receipt: the full total under `payment_terms`
- The receipt number is `<device_id>-<global number, 8 digits>`. The global number is taken from FDMS `lastReceiptGlobalNo` plus one
- The receipt counter and the previous receipt hash chain are maintained per fiscal day
- Receipt timestamps use the `Africa/Harare` time zone and are always later than the fiscal day open time and the previous receipt
- Receipt notes are the credit or debit reason for notes, and a fixed thank-you line for invoices. The print form is `Receipt48`
- Only the buyer name and TIN are sent to FDMS
- Line HS codes: your `hs_code` if given. Otherwise credit and debit notes inherit it from the matching product on the original receipt. Debit notes with no match fall back to a ZIMRA service code by tax type. Any other line without a code is sent as `01010101`

### What happens on submit

1. The payload is validated and the receipt and lines are saved
2. If no fiscal day is open, one is opened automatically. If a close is pending, submission is refused
3. The signature string is built, hashed and signed with the device key
4. The QR code and verification code are generated
5. Fiscal counters for the open day are updated
6. The receipt is posted to FDMS `submitReceipt`
7. The receipt is marked submitted and the day's receipt counter is incremented

If anything fails before FDMS accepts the receipt, the whole operation is rolled back and nothing is saved. If FDMS accepts the receipt but returns red validation errors, the receipt is kept and the errors are logged.

## Fiscal days

Opening a day reconciles the local day with FDMS first, uses FDMS `lastFiscalDayNo` plus one as the new day number, and refreshes configuration and taxes. A day that is `close_pending` or `close_failed` blocks opening a new one.

Closing a day builds the counter strings and payload (sales, sales tax, credit notes, credit note tax, debit notes, debit note tax, balances by payment type), signs them and posts `closeDay`. The local day then moves through:

| State | Meaning |
|-------|---------|
| `open` | Day is open |
| `close_pending` | Close request sent, waiting for FDMS to confirm |
| `close_failed` | FDMS rejected the close |
| `closed` | FDMS confirmed the close |

FDMS usually answers `FiscalDayCloseInitiated`. With the default `FISCGUY_CLOSE_POLL = "background"`, FiscGuy starts a background thread that checks FDMS every 10 seconds, up to 6 times. With `"client"`, nothing is polled and your client should call `get-status/` until the day closes or fails.

## Using the services from Python

Services take a `Device` and do not need an HTTP request.

```python
from fiscguy.models import Device
from fiscguy.services.open_day_service import OpenDayService
from fiscguy.services.receipt_service import ReceiptService

device = Device.objects.get(device_id="12345")

OpenDayService(device).open_day()

receipt, result = ReceiptService(device).create_and_submit_receipt({
    "receipt_type": "fiscalinvoice",
    "currency": "USD",
    "total_amount": "115.00",
    "payment_terms": "Cash",
    "lines": [
        {
            "product": "Consulting Service",
            "tax_id": 517,
            "quantity": "1",
            "unit_price": "115.00",
            "line_total": "115.00",
            "tax_amount": "15.00",
        }
    ],
})
```

`create_and_submit_receipt` adds the device to the dict you pass in, raises a DRF `ValidationError` for a bad payload and `ReceiptSubmissionError` for a processing or FDMS failure.

| Class | Module | Purpose |
|-------|--------|---------|
| `ReceiptService` | `services.receipt_service` | Validate, save and submit a receipt |
| `OpenDayService` | `services.open_day_service` | Open a fiscal day |
| `ClosingDayService` | `services.closing_day_service` | Close a fiscal day. Needs the device, the open `FiscalDay`, its counters and a `{tax_id: name}` map |
| `StatusService` | `services.status_service` | Fetch FDMS status and reconcile the local day |
| `PingService` | `services.ping_service` | Ping FDMS |
| `ConfigurationService` | `services.configuration_service` | Sync taxpayer configuration and taxes |
| `CertificateService` | `services.certs_service` | Renew the certificate |
| `DeviceRegistrationService` | `services.device_registration_service` | Register through ZIMRA |
| `ManualDeviceRegistrationService` | `services.manual_registration_service` | Register from a supplied certificate and key |

## Multiple devices

Any number of devices can be registered. Each REST request acts on one device:

- `?device_id=<id>` on the query string, or `device_id` in the request body, selects it
- With neither, the most recently created device is used

To limit which devices a request may touch, for example per tenant, set `FISCGUY_DEVICE_QUERYSET` to a function that takes the request and returns a `Device` queryset. Receipt listing and detail are scoped by the same hook.

## Access control

REST endpoints require an admin user (`rest_framework.permissions.IsAdminUser`) by default. Replace this with `FISCGUY_PERMISSION_CLASSES`, a list of permission classes or dotted paths.

## Web UI

Off by default. To enable:

```python
FISCGUY_UI_ENABLED = True
```

```python
urlpatterns = [
    path("fiscguy-admin/", include("fiscguy.web.urls")),
]
```

It needs Django's auth, sessions and messages, and a configured cache (used for throttling).

Pages: dashboard, device detail with status and ping, open day, close day, sync configuration, renew certificate, receipt list and detail, API registration, manual registration, and an audit log.

Access uses three model permissions on `Device`:

| Permission | Allows |
|------------|--------|
| `view_receipts` | Dashboard, device pages, receipts |
| `close_day` | Open and close fiscal days |
| `manage_device` | Registration, certificate renewal, configuration sync, audit log |

Replace the permission check with `FISCGUY_ACCESS_CHECK(request, action)`. Device registration and certificate renewal require the user to have re-entered their password within `FISCGUY_REAUTH_MAX_AGE` seconds (default 300). Action and registration views are throttled per user. Responses carry a strict Content Security Policy and no-store cache headers.

## Audit log

Opening and closing days, certificate renewal, registrations and their failures are written to the `AuditLog` table with the user, action, device, IP address and a short detail. Keys, certificates and activation keys are never written to it. Receipt submissions are not audited.

## Security

- The activation key and certificate private key are encrypted at rest with Fernet through `EncryptedTextField`
- The key comes from `FISCGUY_ENCRYPTION_KEY`. If unset, it is derived from `SECRET_KEY` and Django prints check `fiscguy.W001`. Changing the key makes stored values unreadable
- Check `fiscguy.W002` warns if the UI is enabled with `DEBUG` off and secure cookies not set
- The mutual TLS client certificate is written to a temporary directory for the lifetime of each FDMS client and deleted when it closes
- The Django admin hides the activation key, the certificate and the private key

## Settings

| Setting | Default | Purpose |
|---------|---------|---------|
| `FISCGUY_ENCRYPTION_KEY` | derived from `SECRET_KEY` | Fernet key for encrypted fields |
| `FISCGUY_PERMISSION_CLASSES` | `IsAdminUser` | Permissions for REST endpoints |
| `FISCGUY_DEVICE_QUERYSET` | all devices | Function `(request) -> queryset` to scope devices |
| `FISCGUY_CLOSE_POLL` | `"background"` | `"background"` or `"client"` |
| `FISCGUY_UI_ENABLED` | `False` | Turns the web UI on |
| `FISCGUY_ACCESS_CHECK` | model permissions | Function `(request, action) -> bool` for the web UI |
| `FISCGUY_REAUTH_MAX_AGE` | `300` | Seconds a password confirmation stays valid |
| `FISCGUY_LOG_FDMS_PAYLOADS` | `False` | Log FDMS request and response bodies at debug level |

Environment variable `ZIMRA_PROXY` routes FDMS traffic through an HTTP proxy.

Device environment is set per device. Test devices call `fdmsapitest.zimra.co.zw`, production devices call `fdmsapi.zimra.co.zw`.

## Models

| Model | Holds |
|-------|-------|
| `Device` | Organisation, device ID, model details, activation key, test or production |
| `Certs` | CSR, signed certificate, private key, per device |
| `Configuration` | Taxpayer name, TIN, VAT number, address, contacts, operating mode, certificate expiry, QR base URL |
| `Taxes` | Tax table from FDMS, with the standard rated tax flagged |
| `FiscalDay` | Day number, receipt counter, open flag, close state, FDMS status and sync times |
| `FiscalCounter` | Running totals by type, currency, tax and payment type for a day |
| `Receipt` | Type, totals, currency, hash, signature, QR code, verification code, FDMS ID, buyer, credit or debit note reference |
| `ReceiptLine` | Product, HS code, quantity, unit price, line total, tax amount, tax |
| `Buyer` | Name, trade name, TIN, address, contacts |
| `AuditLog` | Who did what to which device |

Receipt numbers are unique per device. Taxes are replaced on every configuration sync.

## Exceptions

All exceptions inherit from `FiscalisationError` and live in `fiscguy.exceptions`: `ReceiptSubmissionError`, `FiscalDayError`, `CloseDayError`, `ConfigurationError`, `CertificateError`, `DeviceRegistrationError`, `DevicePingError`, `StatusError`, `CryptoError`, `RegistrationError`, `PersistenceError`, `DeviceNotFoundError`, `CertNotFoundError`, `ZIMRAAPIError`, `ZIMRAClientError`, `ValidationError`, `AuthenticationError`, `TaxError`, `TenantNotFoundError`.

## Limitations

- Online submission only. Receipts are never queued for later
- One payment per receipt
- Tax inclusive pricing only
- Fixed receipt notes for invoices and a fixed print form
- Buyer data sent to FDMS is limited to name and TIN
- Time zone is fixed to `Africa/Harare`
- Currencies are USD and ZWG
- Background close polling runs in a thread inside the web process and stops if the process stops. Use `FISCGUY_CLOSE_POLL = "client"` if that is a concern

## Testing

```bash
pip install "fiscguy[dev]"
pytest
```

Tests mock ZIMRA and cryptographic calls, so no network access is needed.

## License

MIT
