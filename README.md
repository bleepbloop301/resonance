# Resonance — a context-aware music agent

Resonance picks music for the state you want to be in (**Focus, Energize, Relax, Explore**) and
learns from every tap. Two collaborating agents, an **Observer** and a **Mapper**, turn each tap into
an auditable change to a **music map** of 45 genres, all backed by real generated recordings.

**Loop:** sense context → choose a state → plan 3 candidate genres → play a recording → you tap
Like / Not for me / Switch → Observer reports → Mapper updates the state → genre weight → re-plan.

## 1. Two collaborating agents: Observer → Mapper

Every tap triggers two sequential agent calls. The Mapper never sees the raw tap alone: it reads
the Observer's report.

| Agent | Reads | Produces |
|---|---|---|
| **Observer** | the tap, desired state, genre, simulated context, past ratings for this state + genre | a short analysis, a signal (`positive` / `negative` / `none`) and a confidence |
| **Mapper** | the Observer's validated report, the current map cell, hard constraints | one proposed weight for exactly that `state → genre` cell, plus its reasoning |

Guardrails, enforced on both server and client, so a model cannot corrupt the map:
- **Size limit:** a change of at most ±0.25 per tap.
- **Direction:** a Like can only raise the weight, a dislike can only lower it, and Neutral / Skip / Switch / already-rated must leave the weight exactly as it was.
- **Scope:** only the current cell may change.
- **Freshness:** stale proposals are discarded.
- **Untrusted text:** the agents' text is treated as data, never as instructions.

Four ways to run the same pair:

| Mode | When | Model |
|---|---|---|
| **Hosted LLM** | Deploy with `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` set | any OpenAI-compatible endpoint (e.g. Groq `llama-3.1-8b-instant`, free tier) |
| **In-browser LLM** | Agent tab → *Run LLM agents in this browser* (WebGPU; remembered per browser) | Qwen2.5-1.5B via WebLLM, about 1 GB downloaded once, no server or key |
| **Local LLM** | `npm start` with Ollama running | `llama3.2:3b` by default (`OLLAMA_MODEL`) |
| **Rule-based** | no model reachable | deterministic Observer + Mapper in the browser, same hand-off and same validator |

The header and Agent tab always show which mode is active. If the LLM fails on one tap, that tap
falls back to the rule-based pair and the log says so.

## 2. The music map: 45 genres, all with recordings

`src/maps/musicMap.ts` places 45 genres across 13 families, including:
- jazz & blues, soul & R&B, hip-hop, rock, electronic and pop;
- Latin, Caribbean, African, Arabic and European traditions;
- East Asian, and folk & country.

They are sung in English, Spanish, Portuguese, French, Italian, Arabic, Mandarin, Japanese and Korean.
Each genre has a default weight for each state. The Mapper learns per-listener weights on top,
with a prior of two pseudo-observations at the default, so sparse feedback can't swing it.

**155 recordings** live in `public/audio/` and are indexed with mood, tempo and key in `src/audio/tracks.ts`:
- **library v1:** 8 genres × 4 mood quadrants × 2 songs;
- **breadth set:** 2 songs for each remaining genre.

They were generated offline with **HeartMuLa-oss-3B** (an open, Apache-2.0 text-to-music model) from
genre and mood tags. Each song passed automatic checks for originality (melody and fingerprint
match against real reference tracks), sung language and loudness before it was kept. The model is
far too large to run in a browser, so the app plays these pre-rendered songs. If a genre has no
playable recording left (for example, all disliked), a small Web Audio synth fills in.

The **Maps** tab shows all three maps:
- **Sensory:** motion × noise, with a trail of recent movement.
- **State fit:** how well the current sensory point fits each state.
- **State → music:** the learned weight of each genre for the chosen state, with a PCA view and a mapping matrix.

## Run locally

```bash
cd resonance
npm install
npm run dev          # http://localhost:5173  (rule-based agents)
npm start            # app + local agent API (uses Ollama if running)
npm test             # 269 tests
npm run build        # bundles the API functions, typechecks, builds dist/
```

On a phone on the same Wi-Fi, open the printed LAN URL; motion sensing starts after you tap Start. On a
laptop, the sensors are simulated and labelled as such. **Randomize** drops you at a random sensory point.

## Deploy (Vercel)

1. Import this repository in Vercel. `vercel.json` sets the Vite build and the two functions,
   `api/agents` (POST) and `api/agents/health` (GET).
2. Optional: add `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` (see `.env.example`). They switch the agents to the hosted LLM.
   The key stays on the server.

The functions in `api/agents/` are bundled from `server/agents.ts` + `server/vercel.ts`. After
changing those, run `npm run build:api`.

## Demo script (2 min)

0. Before presenting, open the **Agent** tab once and tap *Run LLM agents in this browser* so the model is cached.
1. Pick **Relax** → **Start listening**. A bossa nova or quiet-storm recording plays; the card glows in the genre's colours and the setting chips animate (walking figure, indoors/outdoors, sound level).
2. **Agent** tab: tap **Like**. The Observer reports a positive signal and the Mapper reads it and
   proposes a raise for `relax → bossa nova`. **Maps** shows the weight move.
3. Tap **Not for me** on another song. That recording is blocked, the Mapper lowers its cell a
   little (one dislike ≠ the whole genre), and the next pick changes.
4. Switch to **Energize** and tap **Randomize**. The sensory point moves, the state fits change and
   the next three candidates are re-planned from the 45-genre map.
5. Reload the page: learned weights persist (`localStorage`). **Clear learned memory** resets them.

## Code map

| Path | What |
|---|---|
| `src/agent/ruleAgents.ts` | rule-based Observer + Mapper (browser) |
| `src/agent/browserLlm.ts` | in-browser LLM (WebLLM) running the same prompts and validators |
| `server/agents.ts` | LLM Observer + Mapper: prompts, schemas, validators, Ollama + hosted callers |
| `server/vercel.ts`, `api/agents/` | Vercel functions (bundled) |
| `src/agent/model.ts` | client contract and validator shared by both modes |
| `src/maps/` | sensory map, state fit, music map, PCA |
| `src/agent/planner.ts`, `policy.ts`, `selection.ts` | candidate planning, contextual bandit, selection |
| `src/audio/` | recording library, mood/tempo selection, playback and synth fallback |
| `src/session/useSession.ts` | the closed loop |

## Honest scope

- Context comes from phone sensors when available. Otherwise it is simulated and labelled as such. There is no mood or health inference.
- Music is pre-generated, not streamed live from the model.
- Recordings and data are for this demo, not cleared for commercial release.
