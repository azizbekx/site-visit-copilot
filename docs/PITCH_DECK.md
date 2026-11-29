# Site Visit Copilot — Pitch Deck

*Reonic Track · Big Berlin Hack · 28–29 Nov 2026*  
*(Open [pitch-deck.html](pitch-deck.html) in a browser to present full-screen or export to PDF via Print → Save as PDF.)*

---

## Slide 1 — Title
**Site Visit Copilot**  
*From messy site photos & conversations to an evidence-backed Reonic checklist.*

- **Track:** Reonic — Site Visit Copilot
- **Partner tech (4):** Google Gemini · Gradium Voice STT · Tavily Search · Aikido Security

---

## Slide 2 — The Problem
**Installer capacity — not demand — is the bottleneck of the energy transition.**

- Every solar or heat pump home visit generates **10–25 unsorted photos** and a **30-minute conversation**.
- Filling Reonic's checklist by hand eats **20–30 minutes per visit** and still misses costly details:
  - Outdated wooden/screw-fuse meter cabinet → **€2,500–€4,500** unplanned swap
  - Corrugated fibre-cement (asbestos-suspect) roof → **€1,500–€4,000** test / abatement surprise
  - Missing hot water tank or missing connection-box photo → **€250–€400** second site visit
- Homeowners frequently guess wrong — and checklists should **flag gaps and contradictions**, never invent answers.

---

## Slide 3 — Our Solution
**Models perceive independently. Deterministic Python decides.**

```
Unsorted Photos + Transcript (+ Gradium Voice Notes) + Any Reonic Checklist
  1. Ingest        Neutral IDs (P01, P02…) — filenames & EXIF never reach the LLM
  2. Photos        Parallel per-photo Gemini vision → slot, quality, answers, hazards + box_2d
  3. Transcript    Parallel per-block Gemini read (blind to photos) → verbatim quotes + segments
  4. Validate      Drop unknown options; verify every quote verbatim against transcript
  5. Reconcile     Agree → filled · Disagree → conflict · Weak → please check · None → missing
  6. Flags & Risk  Deterministic hazard catalogue + Euro cost-at-risk range
```

- **Why two blind passes matter:** Reading photos and conversation separately means a homeowner saying *"the meter cabinet is fine"* next to a photo of screw-in fuses surfaces as an explicit **conflict**, not a hallucinated average.

---

## Slide 4 — Built for Consultants & Planners (User Fit)
- **Action Board:** Visits grouped by next human step (`Decide` → `Gaps` → `Waiting` → `Ready`).
- **Spatial 3D House View:** Parametric house schematic derived directly from the filled checklist, showing roof, meter cabinet, heating, and outdoor unit status + **estimated € at risk**.
- **Grounded Evidence:** Every answer links to a **verbatim transcript quote** or an **annotated photo with `box_2d` bounding boxes**.
- **One-Click Refine & Lock:** Human confirmations are permanently locked; **Gradium voice notes** and new photos run incrementally (~5–7 s).
- **Homeowner Follow-Up Link (`/request/{token}`):** One mobile form collects missing photos *and* answers — Gemini verifies uploads against the requested slot automatically.

---

## Slide 5 — Works on Any Reonic Checklist
- Loads Reonic's full **76-item, 18-photo-slot example checklist** and exports results keyed by **Reonic's original item & part IDs**.
- **Zero-shot custom checklists (`POST /api/checklists`):** Upload any Reonic-schema JSON.
- **Conditional logic (`conditionalAction`):** Demonstrated on our custom **EV Wallbox & Battery Retrofit** (`electricalOffer`) checklist — automatically hides the Heat Pump section when `Heat pump = No` and unlocks Existing PV details when `PV = Yes` (**47/47 checks passed**).

---

## Slide 6 — How We Know It Works (Evaluation & Honest Failures)
**11 complete test visits · 79 photos · 44 planted traps · 57 offline unit/API tests**

| Test Suite | Checks | Traps Caught |
|---|---:|---:|
| Reonic 76-item checklist + Reonic transcripts 1 & 2 | **170 / 172** | **10 / 10** |
| Reonic 76-item checklist + Transcript 3 (**held-out**) | **61 / 64** | **2 / 2** |
| Own short checklist, 5 visits (`v01`–`v05`) | **217 / 219** | **16 / 16** |
| Own short checklist (**held-out**, `v06`) | **47 / 49** | **5 / 5** |
| Synthetic Nano Banana 2.1 house (`v07_schneider`) | **53 / 57** | **6 / 7** |
| Synthetic Nano Banana 2.1 + Custom Wallbox checklist (`v08_weber`) | **47 / 47** | **4 / 4** |
| **Total** | **595 / 608 (97.9%)** | **43 / 44 (97.7%)** |

- **198 / 198** grounded evidence checks (**0 invented answers**) · **75 / 75** photo slots · **36 / 36** false alarms avoided.
- **Where it still fails (tracked openly):**
  1. One harsh flash-glare meter close-up (`v02`) still passes as usable (`2/3` quality checks; `v07` glare+blur+finger is caught).
  2. On synthetic visit `v07`, a combi-boiler photo without a tank did not force a conflict against a spoken *"300 L tank"* claim.
  3. On held-out transcript 3, pairing unrelated photos triggered genuine tile/cabinet conflicts — proving the cross-check works, but showing why matched test visits (`v07`, `v08`) matter.

---

## Slide 7 — Business Impact & Security
**Clear ROI for Reonic installers on Monday morning:**
- **~20–30 min saved** per site visit in manual checklist entry and photo sorting.
- **Fewer second visits** (€250–€400 saved per trip) via one-click homeowner photo & answer follow-up links.
- **Fewer installation-day surprises** (€1,500–€4,500 avoided) by surfacing asbestos roofs, outdated screw-fuse cabinets, and missing hot-water tanks before quoting.

**Security & Partner Stack:**
- **Gemini (`gemini-3.5-flash` + Nano Banana 2.1):** Core multimodal vision/transcript pipeline + synthetic test-visit generation.
- **Gradium:** Real-time on-site voice note transcription (`ffmpeg` pipe-whitelisted).
- **Tavily:** Live, cited German rule lookups on each flagged hazard (TRGS 519 asbestos, VDE-AR-N 4100 meter cabinets, §14a EnWG).
- **Aikido:** Continuous repo scanning + strict upload hardening (PIL decode check, 15 MB / 60 MP decompression-bomb guard, neutral file IDs, security headers, zero committed Reonic data).

---

## Slide 8 — Next Steps to Production
1. **Reonic OAuth & direct API write-back** (export JSON is already keyed by Reonic item/part IDs).
2. **Calibration on real anonymized field photos** (especially dark-basement glare & closed HAK covers).
3. **SMS / WhatsApp trigger** for the homeowner follow-up link right from the missing-item card.
