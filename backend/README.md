# Pelot Loan Tracker - Supabase PostgreSQL Backend & Notifications API

This backend provides the Supabase PostgreSQL schema and Express API for authentication, loan data, and Expo push notifications.

---

## 1. Database Setup (Supabase / PostgreSQL)

1. Create a project at [supabase.com](https://supabase.com).
2. Go to your Supabase Project Dashboard -> **SQL Editor**.
3. Open `schema.sql` from this folder and run the query.
   - It creates:
     - `profiles`: User account details, password/PIN hashes, and roles.
     - `password_reset_codes`: hashed, expiring password reset codes.
     - `borrowers`: Loan recipients.
     - `loans`: Principal amounts, interest, terms, balances, statuses.
     - `payments`: Repayment logs.
     - `notifications`: Notifications with type (`payment_due`, `payment_received`, `loan_overdue`, `security_alert`), priority, read status, and metadata.
     - `device_push_tokens`: Push notification registration for Expo mobile clients.
     - Auto-triggers: Auto sends a notification when a repayment is recorded.
     - Stored procedure `check_overdue_loans_cron`: Detects overdue loans and issues alerts.
     - Row Level Security (RLS) policies and real-time publication.

---

## 2. Environment Variables

Create `.env` in the `backend/` directory:
```bash
PORT=4000
DATABASE_URL=postgresql://postgres:[YOUR-PASSWORD]@db.[YOUR-PROJECT-REF].supabase.co:5432/postgres
SUPABASE_URL=https://[YOUR-PROJECT-REF].supabase.co
SUPABASE_SERVICE_ROLE_KEY=[YOUR-KEY]
RESEND_API_KEY=[YOUR-RESEND-API-KEY]
AUTH_FROM_EMAIL=Pelot <no-reply@your-verified-domain.co.za>
```

The sender address must belong to a domain verified in Resend. Do not commit `.env` or expose these values in the mobile app.

---

## 3. Upgrade an Existing Database for Authentication

The full `schema.sql` includes `DROP TABLE` statements and must not be rerun against an existing database with data. For an existing installation, apply `migrations/20261124_auth_and_password_reset.sql` once in the Supabase SQL Editor. This additive migration adds password/PIN hash columns and the reset-code table without deleting existing records.

Copy `pelot/.env.example` to `pelot/.env` and set `EXPO_PUBLIC_API_URL` to a URL the device can reach, such as `http://192.168.1.20:4000/api` for local-network development. Use HTTPS for a deployed backend.

---

## 4. Running the API

```bash
# Install dependencies
npm install

# Run development server with auto-reload
npm run dev

# Or build and start for production
npm run build
npm start
```

## 5. Authentication Tests

Run `npm run test:auth` from `backend/` to exercise registration, password/PIN authentication, PIN changes, reset-code expiry/one-time use, and request/attempt limits. The suite uses an isolated fake database and a mocked email sender; it does not connect to Supabase or send real email.

---

## 6. Authentication API

- `POST /api/auth/register` creates a profile and stores password/PIN hashes.
- `POST /api/auth/login` verifies email and password.
- `POST /api/auth/pin-login` verifies the PIN against the profile.
- `POST /api/auth/forgot-password` sends a six-digit reset code through Resend. Codes expire after 15 minutes; requests are rate limited.
- `POST /api/auth/reset-password` consumes a valid code and updates the password hash.

## 7. Notifications API Endpoints

### 1. **Get Notifications**
- **GET** `/api/notifications?recipient_id=<UUID>&unread_only=false&limit=30&offset=0`
- Response:
  ```json
  {
    "notifications": [
      {
        "id": "b3e0... ",
        "recipient_id": "...",
        "title": "Payment Received",
        "message": "Received $500 for Kabelo Dlamini",
        "type": "payment_received",
        "priority": "medium",
        "is_read": false,
        "action_route": "/(tabs)/payments",
        "created_at": "2026-11-21T10:00:00Z"
      }
    ],
    "unread_count": 1
  }
  ```

### 2. **Send Notification**
- **POST** `/api/notifications`
- Dispatches notification to database and sends mobile push notification to user's registered Expo devices.
- Body:
  ```json
  {
    "recipient_id": "d13f99e3-...",
    "title": "Payment Due Tomorrow",
    "message": "Reminder: Loan #LN-2026-08 is due tomorrow ($350.00)",
    "type": "payment_due",
    "priority": "high",
    "action_route": "/(tabs)/loans/LN-2026-08",
    "metadata": { "loan_id": "...", "amount": 350.0 }
  }
  ```

### 3. **Mark Single Notification as Read**
- **PATCH** `/api/notifications/:id/read`

### 4. **Mark All Notifications as Read**
- **POST** `/api/notifications/mark-all-read`
- Body:
  ```json
  {
    "recipient_id": "d13f99e3-..."
  }
  ```

### 5. **Register Device for Push Notifications**
- **POST** `/api/notifications/push-token`
- Body:
  ```json
  {
    "profile_id": "d13f99e3-...",
    "expo_push_token": "ExponentPushToken[xxxxxxxxxxxx]",
    "device_type": "android"
  }
  ```

### 6. **Delete Notification**
- **DELETE** `/api/notifications/:id`
