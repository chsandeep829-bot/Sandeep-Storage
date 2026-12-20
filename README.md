# Sandeep Storage

Sandeep Storage is an early-stage, Telegram-backed object-storage API. It uses a private Telegram channel for file payloads and Cloudflare Workers + D1 for the serverless API and object metadata. It does not use a rented VPS or third-party object-storage bucket.

> **Status:** MVP foundation. This is not yet production-certified or a full S3-compatible implementation. The current API is REST-style, not S3 protocol compatible.

## Architecture

- **Cloudflare Worker:** serverless HTTP API.
- **Cloudflare D1:** bucket/object metadata and Telegram message references.
- **Telegram bot + private channel:** file payload storage.
- **API key:** one bearer key for the initial MVP.

Telegram is a transport/storage workaround, not a purpose-built object store. Telegram and Cloudflare availability, rate limits, quotas, and request-size limits apply. The current Worker enforces a 20 MiB per-object limit because the hosted Telegram Bot API's file download limit is 20 MB. Do not use this as the only copy of important data.

## Features in this first foundation

- Health endpoint.
- Create, list and delete empty buckets.
- Upload, list, download and delete objects.
- Private Telegram channel backend.
- Bearer API-key authentication.
- D1 schema and Cloudflare deployment configuration.

## Prerequisites

1. A Cloudflare account with Workers and D1 enabled. No VPS is required.
2. A Telegram bot created with [@BotFather](https://t.me/BotFather).
3. A private Telegram channel. Add the bot as an administrator with permission to post and delete messages.
4. The channel's numeric chat ID (usually starts with `-100`).

## Deploy

### 1. Install Wrangler

```bash
npm install -g wrangler
wrangler login
```

### 2. Create the D1 database

```bash
wrangler d1 create sandeep-storage
```

Copy the returned database ID into `database_id` in `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.

### 3. Apply the schema

```bash
wrangler d1 execute sandeep-storage --remote --file=./schema.sql
```

### 4. Add secrets

Generate a long random API key and add all three values as Worker secrets:

```bash
wrangler secret put STORAGE_API_KEY
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put TELEGRAM_CHAT_ID
```

Paste each value when Wrangler prompts. Never commit real tokens or keys. The bot token and API key must remain private.

### 5. Deploy

```bash
wrangler deploy
```

The command prints your Worker URL, typically `https://sandeep-storage.<your-subdomain>.workers.dev`.

### 6. Verify

```bash
curl https://YOUR-WORKER.workers.dev/health
```

Authenticated API calls use:

```http
Authorization: Bearer YOUR_STORAGE_API_KEY
```

## API reference

See [docs/API.md](docs/API.md) for endpoints and curl examples.

## Important limitations and next work

- This MVP is **not S3-compatible yet**; S3 signing, multipart uploads, range requests and SDK compatibility are not implemented.
- Telegram hosted Bot API file downloads are limited; this Worker currently rejects objects over 20 MiB.
- Cloudflare Worker request-body and execution limits also apply.
- The first version uses one API key. Per-user keys, scoped permissions, quotas and audit logs are future work.
- Object replacement may leave the previous Telegram message in the channel. Add cleanup/garbage collection before production.
- A single Telegram channel is a single backend dependency. Replication, checksums, recovery testing, encryption-at-rest guarantees and monitoring need further engineering.
- The channel must remain private. Do not publish its contents or bot token.

## License

No license has been selected yet.
