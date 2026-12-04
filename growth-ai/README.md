# BILIMDON GROWTH AI

A separate audience-growth service for the Bilimdon Quiz Telegram channel.

## Deployment

Supabase Edge Function: `bilimdon-growth-ai`  
Database: Supabase project `wbciaycoopdpdcutrviw`  
Storage bucket for generated images: `bilimdon-images`

Required Edge Function secrets (names only; never commit values):
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEYS.default`)
- `TELEGRAM_WEBHOOK_SECRET`
- `TELEGRAM_BOT_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`

The function uses the existing `bilimdon_webhook_secret` Vault secret for its private request header. It is deployed with JWT verification disabled, but every request must include the private `x-bilimdon-cron-secret` header. Never expose that value to a browser or chat.

## Discovery

The discovery action checks public Telegram directories and indexed search results across many Uzbek audience categories. Current directory sources include TelegramSearchEngine, TeleAdda Uzbek-language category pages, and TelegramKiosk's Uzbekistan directory. It runs twice daily via Supabase Cron at `0 1,13 * * *` UTC (06:00 and 18:00 Tashkent).

Telegram has no complete public directory. Discovery is limited to publicly indexed channels/groups and must not access private or restricted communities. The first expanded live run discovered 67 public sources; the directory crawl is still being expanded and is not exhaustive.

## Approval and publishing safety

- Every draft starts as `pending_approval`.
- Publishing is blocked unless the draft is explicitly approved AND the source is marked `authorized` with `posting_permission='authorized'`.
- A source must only be marked authorized after the owner confirms the bot has been admitted and the channel/group rules permit posting.
- The service never mass-DMs admins or posts unsolicited content. Source-specific Telegram invite links are generated for the Bilimdon channel; the quiz webhook receives `chat_member` updates and records hashed user identifiers, counting each source/user join once.
- The existing Bilimdon Quiz schedule and 15-question channel posts are not modified by this service.

## Actions

POST JSON actions:
- `health`
- `discover`
- `list_sources`
- `draft` with `source_id` and `content_type`
- `generate_image` with `draft_id`
- `create_tracking_link` with `source_id`
- `telegram_webhook_status`
- `review` with `draft_id` and `decision=approve|reject`
- `authorize_source` with `source_id`
- `publish` with `draft_id`

All requests require the private `x-bilimdon-cron-secret` header.

## AI and cost controls

- Text copy attempts Cloudflare Workers AI; short, generic copy is accepted only within strict length checks. If generation is unavailable or fails validation, a safe template is used.
- Quiz challenge drafts use existing active Bilimdon questions, select a category relevant to the source, and do not reveal the correct answer.
- Generated promo images use Cloudflare Workers AI Flux Schnell, are saved to the existing public storage bucket, and are flagged for visual review.
- Growth image generation is limited to one image per 24 hours.
- Free-tier quotas apply; no unlimited AI usage is promised. Do not enable paid billing without the owner's explicit decision.
