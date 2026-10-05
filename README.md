# Ferryspeed-TrailerHub

A Next.js dashboard for managing trailer bookings, arrivals, departures, and company trailers.

## Environment

Set these server-side variables for the AI Assistant and dashboard runtime:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `OPENAI_API_KEY`
- `OPENAI_MODEL`
- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`
- `GMAIL_REFRESH_TOKEN`
- `GMAIL_FROM_EMAIL`
- `GMAIL_FROM_NAME`
- `DAMAGE_REPORT_TO_EMAIL`

Set these additional private server-side variables for automation scheduler execution:

- `SUPABASE_SERVICE_ROLE_KEY`
- `AUTOMATION_SCHEDULER_TOKEN`

Set these private server-side variables for the Daily Operations Report. Automatic sending stays off unless `DAILY_OPS_REPORT_ENABLED` is exactly `true`. The timezone is the constant `Europe/Guernsey`. Do not prefix these with `NEXT_PUBLIC_`.

- `DAILY_OPS_REPORT_ENABLED` (`false` until test/UAT succeeds)
- `DAILY_OPS_REPORT_HOUR` (Guernsey hour, `0`–`23`)
- `DAILY_OPS_REPORT_RECIPIENTS` (comma, semicolon, or newline separated list)

Set this private server-side variable for the Automatic Damage Report. Sending stays off unless it is exactly `true`. Recipients stay on `DAMAGE_REPORT_TO_EMAIL`, with `DAMAGE_REPORT_RECIPIENT` as the fallback. Do not reuse `DAILY_OPS_REPORT_ENABLED`. Do not prefix it with `NEXT_PUBLIC_`.

- `DAMAGE_REPORT_AUTO_ENABLED` (`false` by default)

On Cloudflare, define the OpenAI variables in the Worker environment or secrets for the deployed app. Keep `OPENAI_API_KEY` private and do not expose it to the browser.
`OPENAI_MODEL` is optional. The application defaults to `gpt-4o-mini` when it is unset. Production may set `OPENAI_MODEL=gpt-4o-mini` as a Worker plaintext variable so the intended model is explicit. Do not prefix it with `NEXT_PUBLIC_`.
Define `SUPABASE_SERVICE_ROLE_KEY` and `AUTOMATION_SCHEDULER_TOKEN` as private Worker secrets/variables only. Do not prefix them with `NEXT_PUBLIC_`.

## Deployment

Use one deployment command for local and CI:

- `npm run deploy`

This command runs:

1. `npm run clean` (removes `.next` and `.open-next`)
2. `npm run cloudflare:build` (OpenNext Cloudflare build)
3. `wrangler deploy`
4. `npm run smoke:postdeploy`

Set `SMOKE_BASE_URL` before running deploy so the post-deployment smoke test can validate `/, /login, /dashboard`.

For AI Vessel Report email delivery, configure Gmail API server-side only:

- `GMAIL_CLIENT_ID`: OAuth client id used to obtain Gmail access tokens.
- `GMAIL_CLIENT_SECRET`: OAuth client secret used to obtain Gmail access tokens.
- `GMAIL_REFRESH_TOKEN`: Refresh token granted with `https://www.googleapis.com/auth/gmail.send` scope.
- `GMAIL_FROM_EMAIL`: Fixed sender email address (expected: `diogofx.04@gmail.com`).
- `GMAIL_FROM_NAME`: Fixed sender display name.
- `DAMAGE_REPORT_TO_EMAIL`: Default Damage Report recipient. Do not hardcode a real address in source. `DAMAGE_REPORT_RECIPIENT` is the fallback when `DAMAGE_REPORT_TO_EMAIL` is empty.
- `DAMAGE_REPORT_AUTO_ENABLED`: Set to exactly `true` to send one automatic Damage Report after a completed vessel inspection with damage. Leave unset or `false` until test/UAT succeeds.

Do not prefix these variables with `NEXT_PUBLIC_`. They must never be exposed to client-side bundles.

Server-side PDF generation is not currently available. Vessel Report email sends branded HTML using the existing report draft. Print/PDF remains browser print.
