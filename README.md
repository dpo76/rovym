# ROVYM — Strength, understood.

ROVYM is a lifting coach for [Hevy](https://www.hevy.com). It reads your Hevy workouts and tells you what they mean: what's working, what's stalled, what to watch, and one thing to try for each. Every verdict shows the numbers behind it, and any verdict can be shared as a story or square image.

**Your Hevy log shows what you did. ROVYM tells you what to do next.**

- Live: https://rovym.app
- Sample check-in (no Hevy account needed): https://rovym.app/app?demo=1
- Built for [Hevy Labs](https://www.hevyapp.com/labs/) · Category: Insight

## What it does

1. **Connect Hevy** with OAuth. ROVYM reads workouts, exercises, routines and your profile (for kg/lb). Body measurements are read only if you opt in.
2. **The engine looks for patterns** across a time range you pick (8 weeks, 12 weeks, 6 months, or all time):
   - **Working:** a change that paid off. For example, going from one to two squat days a week, measured as the weekly gain in estimated 1RM before and after the change.
   - **Stalled:** no new best for 4+ weeks. If the lift is trained once a week, ROVYM suggests a lighter second day.
   - **Watch:** a lift still climbing but with top sets dropping to 1–2 reps. ROVYM suggests a 10% reset.
   - **Pattern:** recovery. How often lifts set a new best after two or more rest days versus one.
   - **Forecast:** at the current trend, when the next round number lands. Shown only when the trend is steady (R² ≥ 0.6).
   - **Strength for bodyweight (opt-in, off by default):** shown only when body weight was logged near both ends of the range.
3. **Swipe through the verdicts**, then a plan that orders the fixes.
4. **Act on it:** "Add to my routines" creates the suggested routine in Hevy, after you confirm.
5. **Share** any verdict as a 1080×1920 story or 1080×1080 square image.
6. **Form check** (`/form`): film a set of almost any lift, or pick a video already attached to a Hevy workout, and get rep-by-rep cues. ROVYM works out the exercise from the movement and asks when two look alike. Body tracking runs on the device; the video is never uploaded or stored. Sample: https://rovym.app/form?demo=squat

### Form check

**Identifying the exercise** (`identify.ts`): joint angles over the set narrow it to a short list of movement patterns. Some exercises trace the same path (a shoulder press and a lat pulldown), so unless the match is distinctive ROVYM asks. For a Hevy video, the exercises logged in that workout usually settle it.

**Coverage** (`catalog.ts`): more than 180 exercise names in 32 movement patterns. The squat and deadlift have their own detailed checks (below). The other 30 patterns share one engine (`moves.ts`): range at each end of the rep, joints that should stay still, torso swing, range shrinking late in the set, lowering speed, left/right travel, and a slow last rep. Not covered: holds, carries, Olympic lifts, cardio, seated calf raises.

**How far it's been tested:** the squat, deadlift, shoulder press, lat pulldown and cable row have been run on real footage. Everything else has only been tested on simulated lifters and is labelled **Beta** in the app.

For the squat and deadlift, ROVYM works out where the camera was and checks what that view can show:

| View | Squat | Deadlift |
|---|---|---|
| Side | depth, hips rising first, chest dropping, heels, balance over mid-foot | hips rising first, bar path, lockout, leaning back |
| Front or back | depth, hips rising first, knees caving in, hips shifting to one side | hips rising first, knees caving in, bar tilting, hips shifting |
| Three-quarter | depth, hips rising first | hips rising first |

- A grinding last rep is noted in every view (not counted as a fault).
- Left and right always mean the lifter's own left and right, whichever way they face the camera.
- A check that couldn't be measured on at least half the reps is left out rather than reported as fine.
- It refuses to guess: short clips, a body out of frame, or the wrong lift get a "can't judge" card with filming tips. It doesn't judge back rounding, because joint points can't show the spine's curve.
- Pose model: Google MediaPipe Pose Landmarker (Apache 2.0), served from ROVYM's own site at `/models/pose_landmarker_full.task`.

### Honesty rules

- Every claim on a card is computed from your data. The check-in is rule-based: no AI writes the text, so nothing can invent numbers. AI is used in one place, the form check's on-device body tracking.
- With too little data (fewer than 8 workouts, under 4 weeks, or no lift done 6+ times), ROVYM says so instead of guessing.
- Warm-up sets are ignored. Estimated 1RM uses the Epley formula on sets of 1–12 reps.
- Body claims appear only when body data exists.
- ROVYM coaches on training patterns only. It gives no medical or injury advice.

## Privacy

Workout data is fetched through ROVYM's server and analysed **in your browser**. Nothing is stored on the server, and Hevy data is never used to train AI models. The sign-in is an AES-GCM encrypted, HTTP-only cookie holding the Hevy tokens. See `public/privacy.html` and [SECURITY.md](SECURITY.md).

## How it's built

```
src/engine/   analysis engine (pure TypeScript, no dependencies)
  analyze.ts    pattern detection and card wording
  stats.ts      Epley e1RM, linear fit, helpers
  format.ts     units, rounding to 5 lb / 2.5 kg, dates
  sample.ts     deterministic sample history for tests; the demo shifts it by whole weeks so its dates stay current
src/form/     form check: exercise names (catalog.ts), identification (identify.ts), squat and deadlift rules (analyze.ts), every other movement (moves.ts), simulated lifters for tests and the demo (synth.ts), in-browser pose reading (pose.ts)
src/app/      React front end (check-in, charts, share images, routine sheet, form check)
worker/       Cloudflare Worker: Hevy OAuth, read-only proxy, routine creation
test/         engine and worker tests (vitest)
```

- **Front end:** Vite + React. Share images are made with `html-to-image`.
- **Server:** one Cloudflare Worker. It handles OAuth (authorization code, server-side token exchange, single-use rotating refresh tokens refreshed in one place only), a proxy limited to five Hevy read endpoints, and a routine endpoint that only accepts routines titled "ROVYM …" in the exact shape the app creates.
- **Hevy API used:** `GET /v1/workouts`, `/v1/workouts/{id}`, `/v1/exercise_templates`, `/v1/body_measurements`, `/v1/routines`, `/v1/user/info`; `POST /v1/routines`. Workout videos are streamed from the media Hevy lists on the user's own workout, never from a URL the browser supplies.
- **Scopes:** read-workout, read-exercise, read-routine, modify-routine, read-body-measurement, read-profile.

## Run it locally

```bash
npm install
npm test                      # all tests: engine, coaching rules, form check (simulated and real footage, every view), OAuth/proxy flow, security
npm run dev                   # front end only; open http://localhost:5173/app?demo=1

cp .dev.vars.example .dev.vars   # add your Hevy client secret and a random SESSION_SECRET
npm run preview               # full app with Hevy sign-in at http://localhost:3000
```

`http://localhost:3000/auth/callback` must be listed as a redirect URI on the Hevy OAuth app (it is).

## Deploy to Cloudflare Pages (free plan)

The live site runs on Cloudflare Pages in advanced mode: the built front end plus one `_worker.js` that serves the API and hands everything else to the static assets.

**Automatic:** every push to `main` runs `.github/workflows/deploy.yml`, which type-checks, runs the tests, builds, and deploys. It needs one repository secret, `CLOUDFLARE_API_TOKEN`, with the permission *Account → Cloudflare Pages → Edit*. A failing test stops the deploy.

**By hand:** `npx wrangler login`, then `npm run deploy`.

**Settings in Cloudflare** (Workers & Pages → rovym → Settings → Variables and Secrets):
- `APP_URL` = `https://rovym.app` (text)
- `HEVY_CLIENT_ID` = `6eb0bc4a62e0e144fe0cd5a2e525a386` (text)
- `HEVY_CLIENT_SECRET` (secret, from developers.hevy.com/apps)
- `SESSION_SECRET` (secret, any long random string)

## Hevy Labs submission checklist

- [ ] Deployed at https://rovym.app, tested with your own account and a friend's (the app allows 10 accounts before review)
- [x] Repo pushed to GitHub: https://github.com/dpo76/rovym
- [ ] Three screenshots: check-in card, plan card, share image
- [ ] Apply at https://developers.hevy.com/labs. Category: **Insight**. One line: "A lifting coach that turns your Hevy log into verdicts, reasons and next steps, with honest data limits."
- [ ] Apply for app review in the developer portal so more than 10 accounts can connect (needed for Community choice)

---

© 2026 David Ostroff Design LLC. ROVYM is an independent project and is not affiliated with Hevy.
