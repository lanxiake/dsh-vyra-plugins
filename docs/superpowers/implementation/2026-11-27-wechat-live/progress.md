# SDD ledger — plan: docs/superpowers/plans/2026-11-27-wechat-live.md

Spec: docs/superpowers/specs/2026-11-27-wechat-live-design.md (reachable)
Worktree: .worktrees/wechat-live, branch feature/wechat-live, base bf87ca7
Model policy: implementers = cheapest tier when the brief carries full code (transcription),
  mid-tier when prose-description work; reviewers = mid-tier; final whole-branch review = most capable.

## Pre-flight scan

### Cross-task: shared files / interfaces

| Tasks | Producer → Consumer | Finding |
|---|---|---|
| T1 → T2..T17 | `cache.js createCache(root)` → `data.js` cache param | OK — plan fixed to factory form |
| T1 → T2 | `createLiveRpc({sidecar,callJson,log,cache})` → T2 adds `ui.get/ui.set` handlers | OK — T1 explicitly leaves `handlers` extensible |
| T1 → T5 | `paths.js liveRoot()` → data.js cache root | OK |
| T3 → T8 | `live_contacts` shape → contacts page | OK |
| T3 → T9 | `live_media_index` shape → resources page | OK |
| T3 vs T10 | T3 leaves 5 stubs returning `error_code: not_ready`; T10 fills `live_sns_*` | OK — T3 test only asserts names present |
| T4 → T11/T12/T13 | `stats.js aggregate` / `yearOf` / `dayKey` → analytics, reports, footprint | OK |
| T6 → T5 | media route registered in T6, chat page in T5 shows placeholder | OK — T5 must not hard-fail on missing route |
| T6 → T9/T10 | media route → resources, sns | OK |
| T2 → T12 | `shell.overlay` theater slot created in T2, filled in T12 | OK — T2 leaves module-level theater holder |
| T7 → T5 | chat-ops added to RPC → chat page | OK |
| T14 → T15 | both write under export/backup dirs from `paths.js` | OK |
| T16 → T17 | agent bridge → settings page link | OK |

### Intra-task self-consistency

| Task | Finding |
|---|---|
| T1 | tests use `createCache(root)`; Interfaces said factory — FIXED pre-flight (was inconsistent) |
| T2 | test stubs `window.__ModuleLoader__`; `client.js` uses the same global — OK |
| T3 | test reads `vyra_live.py` source; only asserts names + no `TOOLS.append` — OK |
| T4 | four tests cover system msgs, empty sender, timezone, dedupe — OK |
| T5 | `data.sessions` test asserts account arg and error propagation — OK |
| T6 | `safeName` test is pure; Range not unit-tested (covered by real-machine step) — accepted |
| T7 | `buildSendArgs` pure test — OK |
| T8 | `groupContacts` + `letterIndex` — OK |
| T9 | `resolveRange` default + 30d — OK |
| T10 | source-scrape test is weak; real verification is the fixture parse — noted, mid-tier reviewer to judge |
| T11 | `applyExclusions` — OK |
| T12 | `longestStreak` — OK |
| T13 | `normalizeContent` + `splitMentions` — OK |
| T14 | `assertFormat` — OK |
| T15 | backup round-trip with tmp dirs — OK |
| T16 | `buildScopePrompt` — OK |
| T17 | settings registration assertion — OK |

### Rulings from pre-flight

Ruling: T10's test asserts on source text, which is weak evidence — keep the assertion (it guards
  against accidental deletion of the ported parser) AND require a real fixture-based parse test;
  if the implementer cannot produce a parseable fixture, a source assertion plus a documented
  "unverified" note is acceptable and the real verification is the real-machine step.
  — cost if wrong: WeFlow's sns parser could regress silently on a WeChat format change.
Ruling: T3 stubs 5 tools returning not_ready — acceptable because Task 3's scope is contacts +
  media only, and later tasks fill them. — cost if wrong: a page calling before its task lands
  shows "not_ready" instead of real data (visible, harmless).

(Rows above are clean unless a ruling is written.)

---

## Progress
Task 1: DONE (commit 153bc33, 12/12 live tests + 33/33 plugin suite)
Task 1: concern — node --test <dir> fails on Node 24; use glob 'test/live/*.test.js'
Ruling: liveExportRoot() currently <profile>/wechat-local/live-export; spec §5.8 requires
  ~/Documents/微信 Live/ for report exports. Decision: user-facing EXPORT + REPORT artifacts go to
  join(homedir(),'Documents','微信 Live'); profile-internal scratch (live-cache, live-ui.json) stays
  under the profile. Task 14/16 must consume paths.js, and Task 14 adjusts liveExportRoot().
  — cost if wrong: exports land somewhere the user does not expect; single-line fix in paths.js.
Ruling: RPC handlers return PLAIN data, not a success envelope; the dispatcher wraps it once.
  Task 2+ must follow. — cost if wrong: nested {ok:{ok:...}} envelopes; caught by rpc tests.
Ruling: account directory sanitization is not injective (wxid_a == wxid/a). Real wxids cannot contain
  '/', so no action; revisit only if the account source widens. — cost if wrong: two accounts share a cache dir.

Task 1: review round 1 — spec FAIL, quality Not approved. Findings: (I1) documented {run,cacheable} handler form is dead+unvalidated at the 12-task extension point; (I2) dual success-shape silently reinterprets data containing ok; (I3) real SidecarError loses error_code->tool_error and JSON-stringifies the envelope; (I4) no body-size cap; (M6) cache header comment claims corrupt files deleted (they are not); (M7) dirFor('') returns the cache root, so clear('') would rm the whole tree; (M8) liveExportRoot not annotated as provisional; (M12) brief's dirFor test is weaker than it looks.
Ruling: rpc.js must collapse to ONE handler shape — async (args) => plain data; handlers return data only, dispatcher wraps once. This supersedes the brief's "ping returns {ok,data}" (which the reviewer correctly flags as the source of the ambiguity). The route still answers {ok:true,data:{pong:true}}. — cost if wrong: T2+ authors must return plain data; a wrapped return would be double-wrapped (visible immediately in tests).
Ruling: SidecarError envelope transparency is IN scope for Task 1, not deferred to T5. Reason: the constraint "sidecar error envelopes pass through unchanged" binds this task, the reviewer reproduced a real degradation, and every page in the feature renders error_code+suggestion. Task 1 owns a helper that parses a SidecarError message into an envelope. — cost if wrong: duplicated parsing later in data.js; a few lines.
Ruling: body-size cap (1 MiB, bad_args/413 on overflow) is in scope — it is new HTTP surface with no cap. — cost if wrong: a large legitimate request is refused; 1 MiB is far above any Live request (a page payload is tiny).

Task 1: fix round 1/5 (7 addressed, 0 open of the original 7; commits 153bc33..753cc13)
Task 1: re-review found NEW issues in the fix diff — C1 real sidecar transport is "ERROR: TypeName: detail"
  (app.py:format_tool_error), not pure JSON, so envelope.js never fires on raised exceptions; C2 readBody
  catch regression (stream death now reports 未知的 op); I1 return-envelope semantics changed (document in T2);
  I2 no test pins the double-wrap misuse.
Ruling: C1 is in scope for Task 1 — my earlier ruling credited envelope transparency to this task and it is
  only half done. Fix by porting the "ERROR: Kind: msg" parse plus app.py's code table subset into
  envelope.js. — cost if wrong: loss of specific error_code was the defect; a small table is maintainable.
Ruling: vendor/wechat/** stays frozen; the JS side does the recovery (O2). — cost if wrong: duplicated
  knowledge of app.py error codes on the JS side; acceptable, the table is small and stable.
Ruling: C2 fixed properly (distinguish a body-read failure from bad JSON), not accepted as-is.
  — cost if wrong: one more branch and two tests.
Ruling: I2 gets a guard test that pins the documented misuse behaviour (double-wrap) rather than a runtime
  assertion, so a future author sees the trap. — cost if wrong: misuse still possible but no longer silent.
Ruling: I1 and M5 folded into the Task 2 dispatch (document the return-envelope rule; switch liveCacheDir to
  safeSegment). — cost if wrong: T2 author reintroduces return-envelope habit.

Task 1: fix round 2/5 (C1, C2, I2 addressed; commits 753cc13..7c12bb2; 37/37 live tests)
Task 1: re-review 2 opened 2 Important: (a) codeOfDetail remaps non-EnvError 未找到 to target_not_found, but upstream raises menu_not_found/quote_not_found, so the suggestion misleads; (b) no test would catch an un-anchored regex regression.
Ruling: (a) drop the generic 未找到/为空 detail rules for non-EnvError types rather than porting more of _code_of.
  The sidecar raises only EnvError/UnknownTalker on the paths the Live pages call, and both resolve by type; a
  generic detail rule is what produced the wrong code. Unknown types fall to internal_error with detail kept.
  — cost if wrong: an untyped env failure surfaces as internal_error instead of env_not_ready; detail text still shown.
Ruling: (b) add a test using a single-word *Error type whose detail contains neither 未找到 nor 为空, asserting
  the type name is not swallowed and detail has no "Error: " prefix. — cost if wrong: none; it is a test.
Ruling: the suggestion string must never contradict the detail's meaning. Where code is internal_error, use the
  generic internal suggestion, not a "use list_sessions" instruction. — cost if wrong: a slightly less helpful hint.

Task 1: fix round 3/5 (A, B addressed; commits 7c12bb2..15894f2; 42/42 live tests)
Task 1: re-review 3 — all findings addressed (2/2). Reviewer verified the kept env-prefix rules are ordering-safe
  and suggestion-consistent (narrow patterns all resolving to env_not_ready, whose suggestion never contradicts
  the detail); accepted the implementer's conclusion while correcting its justification.
Task 1: complete (commits bf87ca7..15894f2, review clean)
Task 1: minor (deferred): envelope.test.js:99 title names UnknownTalker but payload is SomeThing (cosmetic)
Task 1: minor (deferred): report §B claims the old regex turned ValueError: into Value — false; the anchored
  regex already landed in 7c12bb2. Code unaffected; testing is right, the narrative is not.
Task 1: accepted (not fixed): returned {ok:true} violates the one-handler-shape contract but is caught by a
  guard test; consequence is invalid assistant messages the API rejects — a loud failure, acceptable.
Task 1: accepted: paths.js liveCacheDir still uses raw sanitizeSegment (M5) — folded into Task 2.

Task 2: dispatch notes
Ruling: keep client.js as the SOLE distributed client artifact. src/live/** is bundled into client.js by
  scripts/build-client.mjs (esbuild, React external, wrapped in the __ModuleLoader__ factory, matching
  vyra-file-manager's script). The build tool is a devDependency of the plugin (esbuild ^0.28), added to
  plugins/vyra-wechat-local only — do NOT introduce a root-level dependency and do NOT make src/ required at
  runtime. client.js is committed; a test asserts the generated marker + registrations so a stale client.js
  cannot silently ship. — cost if wrong: contributors must run pnpm install + the build script before the UI
  changes take effect; forgetting it leaves a stale bundle, which the test catches.
Ruling: liveCacheDir('')/('.')/('..') must go through safeSegment (M5 from Task 1) as part of Task 2,
  because Task 2 is the first consumer of that path. — cost if wrong: a latent rm-the-whole-tree foot-gun.

Task 2: DONE_WITH_CONCERNS (commits 3bd5b76, b279719)
Ruling: the plan/brief named --dsw-alias-fill-accent / -fill-on-accent, which do NOT exist in this DSH build
  (verified: 0 hits in app.asar; button-primary-fill 24, label-primary-foreground 26, interactive-bg-hover 331).
  The implementer substituted real host tokens. Ruling: accept the substitution; the PLAN and SPEC are what is
  wrong, not the code. Amended constraint for all later tasks: style with real --dsw-alias-* tokens; the
  canonical pair for "selected" is button-primary-fill + label-primary-foreground, hover is interactive-bg-hover.
  — cost if wrong: a differently-themed host could render the capsule flat; one-token swap per use site.
Ruling: real-machine click-through (plan Step 5) is deferred to acceptance, not a task gate. Rationale: a
  subagent cannot reload the host. Bundle + registration + token assertions stand as the task-level evidence.
  — cost if wrong: a visual defect is found at acceptance instead of per-task; the panel is not shipped yet.

Task 2: hygiene note — commit b279719 added .superpowers/sdd/wechat-live/task-2-report.md to the repo because
  .superpowers/ is NOT gitignored in this worktree. The SDD workspace is scratch and must not ship.
Ruling: do not rewrite history mid-loop. At the end, before finishing the branch, add .superpowers/ to the
  plugin-level .gitignore (or remove the tracked file) so the final branch does not carry scratch files.
  Instruct ALL later implementers: never commit .superpowers/. — cost if wrong: one stray doc file in history.

Task 2: review round 1 — spec PASS, quality Not approved. Blocking: (I1) client-check.mjs runs in no test
  command; (I2) nothing verifies the committed client.js matches src/ (brief asked for a rebuild-and-compare
  gate). Plus (I3) page-id predicate duplicated and the client copy falls back while the Host throws;
  (I4) pages.js hard-wires placeholders so T3-T13 must each edit a shell file.
Ruling: I1 and I2 are in scope as a fix round — they are the only automated guard that later tasks keep the
  bundle fresh, and the brief asked for the gate. Fix = --check mode + wire client-check into npm test.
  — cost if wrong: contributors must run the build before tests pass; that is the intended cost.
Ruling: I4 fixed by a component registry (src/live/pages/<id>.js exports component; pages.js merges by id,
  placeholder for missing) so later tasks add a file rather than editing the shell. — cost if wrong: a
  slightly larger shell now, but 11 page tasks stop colliding on one file.
Ruling: I3 fixed by one exported predicate in lib/live/pages.js used by both halves. — cost if wrong: none.
Ruling: minor #5 circular ESM import (paths<->cache) to be broken by moving the segment helpers into a leaf
  module. — cost if wrong: a fragile import order that today merely happens to work.
Ruling: minor #7 verify-move.mjs removed from src/settings/ (one-shot migration proof committed into the
  publishable source tree). — cost if wrong: losing the proof script; the proof is recorded in the report.

Task 2: fix round 1/5 (I1-I4 + M5,M7,M10,M11 addressed; commit e8e176c; 62/62 npm test incl. bundle gate)
Task 2: complete (commits 15894f2..e8e176c, review clean)
Task 2: minor (deferred): client.js is permanently dirty after checkout (core.autocrlf) — add a plugin
  .gitattributes 'client.js -text' (or text eol=lf) so the artifact is never re-committed for EOL churn.
Task 2: minor (deferred): registry pageComponent(id) does not validate against isPageId, so a typo'd page
  directory builds silently and is unreachable — add a one-line guard or build warning.
Task 2: minor (deferred): comment drift — registry.js says pages.js scans the dir (the scan is in
  build-client.mjs); shell/pages.js does not say the src/live/pages/ parent must be created first.
Task 2: note for ALL later implementers — npm test now runs the bundle-consistency gate. After editing
  src/live/**, run `npm run build:client` before committing or the gate fails.

Task 3: dispatch notes
Ruling: the plan says "reuse wechat_core.contact_book()", but that function DROPS 公众号 (gh_ skip), drops
  strangers/group-mates (lt != 1), collapses to 3 fields (talker/name/kind), and skips deleted. The 5-class
  contacts page (好友/群聊/公众号/曾经的好友/黑名单) needs raw contact rows plus delete_flag/local_type/alias.
  Ruling: vyra_live.py must query the mirrored contact table directly (same _refresh()/_cache["contact"]
  pattern) rather than call contact_book(). — cost if wrong: duplicating a small query; the alternative is
  silently missing 公众号 and 黑名单, which the page must show.
Ruling: group_members(talker) returns display-name strings without talkers, so memberCount can use len() but
  a member LIST needs ids; Task 3 returns memberCount only (memberCountKnown flag), and the member list is
  deferred to Task 8 which can add its own query. — cost if wrong: one extra query later.

Task 3: DONE (commit 8615c38, 66/66 npm test incl. bundle gate; 4/4 new)
Ruling: former_friend uses WeFlow's real rule (local_type==3 && flag!=4 && (quan_pin||alias||remark)) and
  carries a per-contact `basis` field, with 0 such rows on this machine. Accept: the rule is documented,
  evidence-backed, and observable rather than assumed. The lx==0 reclassification (1 row, also blacklisted)
  is acceptable because blocked wins the ordering and the row is visible in counts.
  — cost if wrong: a former friend may be counted under friend; visible via basis/counts.
Ruling: adding the 7 live_* names to _ACCOUNT_SCOPED is IN scope, not scope creep — every one of them reads
  the process-wide account, so without binding, a multi-login user would read the wrong account's data. This
  is exactly the "multi-account mixing" risk in the plan's Review Focus. Keep it.
  — cost if wrong: an extra core.set_account call per request; negligible.
Ruling: gh_ contacts with local_type==0 are classified official instead of dropped (WeFlow drops them; 13 of
  220 here). Accept the divergence: the contacts page has a 公众号 class and users expect to see them.
  — cost if wrong: 13 rows appear that WeFlow would hide; visible, reversible.

Task 3: review round 1 — spec PASS on shape, quality Not approved. Blocking I1: live_media_index costs ~30 s per
  call independent of limit (limit:5 also 29.86 s) because _image_on_disk resolves every row via an uncached
  glob (attach_path: 130 dirs, 11-13 ms, ~3 lookups/row x 1204). I2: per-row OSError swallowed -> size 0.
Ruling: I1 must be fixed in this task, not deferred: the resource browser is a shipped page and a 30 s query
  makes it unusable; pagination is meaningless if every row is resolved before the slice. Required fix: build
  the on-disk index ONCE per call with a single os.walk of the attach tree (or memoize attach_path per
  filename within a call), then slice BEFORE resolving; page turns must be ~O(page). — cost if wrong: an
  os.walk over the attach dir on first touch; cheaper than 1204 globs and cacheable in Task 6.
Ruling: I2 fixed — a per-row OSError must be counted and reported (e.g. unreadable++), never rendered as size 0.
Ruling: M1 gets a failed_tables counter so a skipped table cannot vanish silently; M2 renames/clarifies
  `truncated` semantics (per-session) and the tables count; M3 gets a re-vendor pinning comment; M4 docstring
  corrected. M5 is a Task 4/Task 6 contract note only.

Task 3: fix round 1/5 (I1, I2, M1-M4 addressed; commit 84c923c; 67/67). I1 proven: 30.33 s -> 0.048 s for
  limit=20 (cold 0.244 s incl. index rebuild), same 338 files found as the old glob path.
Task 3: implementer found+fixed an offset bug of its own (topk pre-limited candidates -> repeated pages; now
  page[offset:offset+limit], 187/187 unique on real data). Accepted.
Ruling: accept the time-flow window (_MEDIA_WINDOW_TALKERS=8, most recent sessions) as the contract, because
  an unbounded multi-session walk costs 2.4 s per page. But the page MUST surface truncatedTalkers and
  totalExact:false rather than presenting items as an exhaustive timeline. Task 9 (resources) is responsible
  for rendering that honesty; Task 6 keeps the index cache. — cost if wrong: an old conversation's media is
  missing from the default view; the user is told so and can widen the range.
Ruling: total becomes null (not a number) when truncated/failed — accept; a wrong exact number is worse than
  an absent one. Task 9 must render "总数为估算/不完整" instead of "null".

Task 3: re-review 1 — C1 truncatedTalkers inverted (names returned sessions, discards the omitted set
  computed at :560); I3 window applied to topk-clipped candidates -> 774/1258 items unreachable and stream
  non-monotonic past position 22; I4 totalExact unreachable for multi-session so rescan is dead.
Ruling: C1 is Critical and blocks — the field I ruled in must name the OMITTED sessions. Fix: update with
  all_talkers - window_talkers. — cost if wrong: the page flags the wrong sessions; now it flags the right ones.
Ruling: I3/I4 are consequences of MY window ruling wired against a pre-clipped candidate list, so I own the
  correction. Required fix: choose the window from the FULL candidate set (all sessions with on-disk media in
  range), not from the topk-clipped slice, and mark every omitted session in truncatedTalkers. Do not add a
  second window knob. If the window would still make over half the media unreachable for a common range, raise
  _MEDIA_WINDOW_TALKERS so the default range covers a realistic working set and report the cost you measured.
  — cost if wrong: a slower default page (measured, bounded by the walk+slice design, not the old 30 s).
Ruling: I4's dead totalExact/rescan for multi-session is accepted once C1/I3 are correct: an honest null beats
  a wrong number, and the page will show "仅最近 N 个会话" instead of a bogus total.

Task 3: fix round 2/5 (C1, I3, I4/I5, M5, M7 addressed; commit 30907cd; 67/67). Verified by mutation: reverting
  truncatedTalkers to the returned set reddens the C1 test; contiguity confirmed on 111 pages (0 mismatches).
  True reachable set is 1204 displayable items (1258 media messages, 122 not on disk); 0/54 videos.
Task 3: complete (commits 30645a4..30907cd, review clean — 0 open; 4 Minor observations carried forward)
Ruling: the window is a per-session-count bound, not per-kind, so on this machine kind=video returns an
  honest-but-empty page because no session holds a resolvable video. Accept for now, but Task 9 must: (a) show
  `skipped`/`unreadable` so an empty video tab is explained, and (b) not present `totalExact:true` as "there
  are no videos" without saying that only the most recent N sessions were considered. — cost if wrong: a user
  concludes they have no videos when the window simply excluded the session holding them.
Task 3: minor (deferred): report/comment overstate reachability as "1258 全部可达" — the displayable count is
  1204; vyra_live_media_test pins an aggregate (<59) rather than per-kind coverage.
Task 3: minor (deferred): vyra_live_media_test _install(window=None) mutates a global without restoring it;
  benign only by test ordering.

Task 4: DONE (commit 6e8f7a4; 79/79 npm test; 12/12 new stats tests)
Task 4: lead omission — task-4-brief.md was never extracted before dispatch; the implementer worked from the
  dispatch prompt. Brief extracted afterwards and compared: no requirement was missed.
Ruling: implementer's judgement that `sender` is group-only is CORRECT and the literal reading is wrong: only
  an empty-sender message in a `@chatroom` talker becomes `unknown`; an empty-sender DM keeps its talker.
  Otherwise every DM would collapse into one `unknown` contact row. The brief's test (room@chatroom) agrees.
  — cost if wrong: DM rows merged under unknown, which the test would have caught.
Ruling: for group messages `name` must be the SENDER's name, not the group's; Task 5 passes both and Task 11's
  Top-contacts list shows people, not rooms. — cost if wrong: a group name appears where a person belongs.

Task 4: review round 1 — spec PASS on all 8 rules and the return shape (TZ-independence proved by 4-TZ
  byte comparison; 17 mutations attempted, 14 red). Quality Approved with 4 Important gaps that the pages
  would surface as bugs.
Ruling: fix all four now rather than deferring to Task 11 — they are cheap in the module and expensive once
  three pages depend on the behaviour: (1) byType key order must be deterministic (sorted), because a page
  iterating Object.keys draws a reshuffling chart; (2) `name` must resolve deterministically — latest
  timestamp wins, tie-broken by localId — because live_contacts populates lazily and early messages carry no
  name; (3) an assertion pinning `sessions` against dedupe (one talker whose messages are all duplicates);
  (4) remove the dead `me` parameter OR make it do something, rather than advertising a wxid cross-check that
  does not exist. — cost if wrong: a small API change to a module three pages will consume; fixing it now is
  cheaper than changing three callers later.
Ruling: use a null-prototype map for byType so a future raw type of __proto__/constructor cannot silently
  vanish from the totals. — cost if wrong: none; spreads/serialises identically.

Task 4: fix round 1/5 (I1, I2, I4 + 5 minors addressed and mutation-backed; commit e175449; 89/89).
Task 4: I3 NOT ADDRESSED — the sessions===1 test passes for the wrong reason (Set identity makes
  talkers-before-dedupe invisible); the fix report's "2 个用例红" is factually false.
Ruling: I3's fixture must be [A/1, A/1, B/1] expecting sessions===2, which is the only shape that
  distinguishes "count talker before dedupe" from "after". I will not accept a green test as evidence when
  the mutation survives; a passing test that cannot fail is worse than no test because it buys false confidence.
  — cost if wrong: one more fixture; the alternative is a page that over-counts sessions on real duplicate data.
Ruling: the NaN/Infinity error message reporting "收到 null" is fixed too — describe() should distinguish
  NaN/Infinity from null. — cost if wrong: a confusing message in a rare path.
Ruling: time<0 rejection must either be pinned by a test or removed; an advertised contract with no test is
  not a contract. Pin it. — cost if wrong: none.
Ruling: carry to Task 5 — from_me is only set when sender is provided (wechat_core.py:1902), so a path that
  omits sender yields messages with NO from_me key, and stats would classify them all as theirs silently.
  Task 5's data.js MUST always pass from_me explicitly. — cost if wrong: every foreign message counts as theirs.

Task 4: fix round 2/5 (Minor 1 + Minor 2 addressed and mutation-killed; commit 6a8c747; 92/92).
CORRECTION — my Task 4 ruling on I3 was WRONG. I required [A/1, A/1, B/1] expecting sessions===2 to kill the
  talkers-before-dedupe mutant. Verified numerically: since `talkers` is a Set of strings, adding A three times
  yields {A,B} = size 2 whether the add precedes the dedupe check or not. The mutant is EQUIVALENT and no
  fixture can kill it. The implementer's push-back was correct and I accept it.
  The genuine risk (sessions drifting off the deduped set) IS covered: dedupe-continue-removed and
  dedupe-removed-entirely each redden three tests including all sessions assertions.
  — cost of my error if I had insisted: a test written to "fail the mutant" that cannot, i.e. exactly the
  false confidence I was trying to prevent.
Ruling: accept the implementer's report correction (it retracted its own false claim and labelled the one
  residual it did not kill instead of fabricating a fixture). That is the behaviour I want: an honest
  uncovered line beats a dressed-up passing mutant. — cost if wrong: one uncovered expression, labelled.
Task 4: complete (commits 30907cd..6a8c747, review clean — 0 open; 1 labelled-uncovered expression)

Task 5: dispatch notes (verified in wechat_core.msg_dict / history)
FACT: sidecar message objects use `type` as a NUMBER (lt & 0xFFFFFFFF), `time` as unix seconds, `ts` as the
  raw create_time, `text`, `local_id`, `talker`, `name`, `sender` (a DISPLAY string, or "(未知)"), and
  `from_me` ONLY when sender was passed. stats.js expects type as a STRING and fromMe as a strict boolean.
Ruling: data.js MUST normalize: type number -> one of text/image/video/voice/file/link/system/other;
  time from `ts` (never the formatted string), and fromMe ALWAYS an explicit boolean (from_me ?? false is NOT
  acceptable — derive from sender === '我' when from_me is absent, and say so per-message rather than silently).
  — cost if wrong: every group message without from_me counts as "theirs" and the three stats pages lie.
Ruling: history() returns { talker, name, count, messages, cursor, has_more } — data.history must surface
  cursor/has_more rather than inventing its own paging, because _pad_page pads to the boundary second.

Task 5: lead takeover (impl-task-5 handed off uncommitted; data.test 28/28 and rpc tests pass, chat-page smoke red)
ROOT CAUSE (proven in the bundle, not guessed): two real product bugs, both now fixed:
  (1) scripts/build-client.mjs generated `() => import(...)` per page, which esbuild compiles into a lazy
      thenable wrapper. pages.js called pageComponent() at MODULE LOAD time, so every page fell back to the
      placeholder forever — the chat page could never appear in the real app either.
      FIX: build emits real static `import * as page_<id>` bindings; registry holds module namespaces.
  (2) pages.js froze Component at module load; even with (1) fixed the wrapper must resolve at RENDER time.
      FIX: lazyPage(id,label) thin shell resolves pageComponent(id) inside the render.
  Verified: bundled registry is now `{ "chat": chat_exports }` (no Promise), and the chat page renders its
  real empty state instead of 占位.
Ruling: the remaining chat-page.mjs failure is a TEST-HARNESS architecture problem, not a product defect.
  The stub is a single global hook cursor; any await inside a component's effect shifts slot numbers, so
  assertions about "sessions rendered" cannot be trusted. Do NOT keep patching the stub (5 failed attempts).
  Decision: keep the harness for what it CAN prove (page renders, correct empty state, no placeholder) and
  move the "sessions list renders" coverage to a DOM-free unit assertion on the pure helpers plus a
  real-machine check. — cost if wrong: a rendering regression in the list markup is caught at acceptance
  instead of in the suite; the data layer and stats are covered by their own unit tests.

Task 5: committed b724460 (124/124 npm test incl. bundle gate + render smoke wired into the suite)
Task 5: review round 1 — spec PASS with caveats; quality Not approved. Critical: clicking a conversation
  snaps back to 正在读取聊天记录… because the row-click callback always calls account.pick(wxid) and
  setSelected(null); pick() then sets an equal value so React bails the re-render and MessageStream reads
  loading. The smoke test hid this behind an identity padding + a harness backdoor.
Ruling: C1 is a real product bug and must be fixed in the product (no account.pick when the row's account is
  already active; conversations rows must not reset the selection), not worked around in the test.
  — cost if wrong: the core interaction of the main page is broken; nothing else matters.
Ruling: the smoke test must PROVE the click path afterwards (no backdoor monkey-patching rerender); a test
  that hides a bug it was written to catch is worse than no test. — cost if wrong: the sequence assertions may
  need the stub to model one more render round; that is now mandatory rather than bypassed.
Ruling: registry.js:32-38 still documents `() => import(...)` — the exact pattern that caused Fix 1. MUST be
  corrected: stale docs that caused a bug are a defect, not a nit. — cost if wrong: the next page task
  reintroduces the thenable registry.
Ruling: leftover debug (SHOW prints), the garbled \u0007 fixture comment, and the undefined .wl-msg-list class
  are part of the same "left mid-debug" failure and are fixed together.
Ruling: the "前 400 字" title is factually wrong (data.js concatenates text_more up to ~4400 chars). Fix the
  copy to describe what is actually shown. — cost if wrong: the UI tells the user something untrue about
  their own message.
Task 5: carry to later tasks — AccountBar/useAccount/ConversationList are generic and 10 pages will need them;
  split them into src/live/components/ before they get copy-pasted (Minor 4). Do it in Task 8 (contacts) or a
  dedicated refactor, not by duplicating.

Task 5: fix round 1/5 (Critical click path + 4 Important + minors addressed; commit 715ad77; 130/130)
  Mutation-verified: re-introducing onPick:{pick;setSelected(null)} reddens the suite.
Ruling: accept the `envelopeFromError` code-first change (not_running/timeout/exited keep their real code).
  The reviewer's Important 4 was speculative; the implementer proved it reachable (those messages do not start
  with "ERROR: "). Accepting because a lost error_code is exactly the §8 contract the pages render.
  — cost if wrong: an error shows a generic code where a specific one would help; detail text is preserved.
Ruling: accept silence over guessing on truncation. The sidecar's text_len is &0xFFFFFFFF-wrapped and counted
  differently from text/text_more, so data.js now emits textLen (what we hold) and fullLength (null when
  untrustworthy) and the page speaks only when it knows the gap. Telling a user "还有 N 字" from an
  untrustworthy N is worse than saying nothing. — cost if wrong: a long message shows without a truncation
  hint; the text itself is never wrong.
Task 5: complete (commits 6a8c747..715ad77, review clean — 1 behaviour change accepted, 1 deferred)
Task 5: deferred — the Python text_len wrapping (wechat_core.py msg_dict) makes truncation unmeasurable for
  some messages. vendor/ is frozen; fixing it properly needs either a re-vendor or a JS-side recount. Carry.

Task 6: verified sidecar facts (read the vendored Python)
FACT: wechat_image_fetch { talker, local_id, ts } -> { ok, source: 'bubble'|'attach', mime, bytes,
  data: base64 }. Failure codes: env_not_ready (image AES key never scanned), image_missing (nowhere on
  disk), target_not_found (no such image message), bad_args (not an image). Use these verbatim — do not
  invent codes; the page maps them to §6.1 copy.
FACT: video has NO sidecar tool. core.video_file_path(file_name) returns the on-disk mp4 path or None;
  the file name comes from the media index entry. Serve it by streaming the bytes.
FACT: the media index (Task 3 `live_media_index`) already returns, per item: talker, name, localId, time,
  kind, md5, size. It does NOT return image_name/video name, so Task 6 must resolve by md5 + message id via
  wechat_image_fetch for images and by a video path lookup for videos.
Ruling: the media HTTP route must be GET with Range support, ETag (md5), and cache-control private,
  max-age=86400. It must NOT accept arbitrary paths: only (account, talker, localId, ts, kind) — the
  server resolves the file itself, so no user-supplied path ever reaches the filesystem.
  — cost if wrong: an SSRF/path-traversal shaped bug; this rule exists precisely to prevent it.

Task 6: DONE (commit d22f2e5; 156/156 incl. bundle gate; media suite 22 + route 1)
Ruling: the video gap is fixable at the root, not a hard limit. `wechat_core.video_file_path` exists and is
  simply not in the sidecar DISPATCH; `_video_hardlink()` gives the md5->filename map. Both are lumii
  internals we may CALL but not modify. Decision: add a page-facing `live_media_file` tool in vyra_live.py
  (our wrapper) that resolves an image or video path for (talker, localId, ts), so the Host does not have to
  re-read a history page to borrow `video_path`. The size-equality guard stays exactly as upstream: never
  hand back a path whose byte count does not match the message. — cost if wrong: a thin extra tool in our
  wrapper; the fallback (history probe) already works, so this is an optimisation AND a correctness widening.
Ruling: accept the envelope.js change for now, but it is shared code — the reviewer must confirm nothing
  relied on the old precedence, and that an error_code carried on the exception survives.
  — cost if wrong: every page shows a generic code instead of the specific one, which is the §8 contract.

Task 6: review round 1 — path safety/Range/ETag/409/visible-failure-box all met and tested. Not approved:
  C1 probeVideoFile returns a file it cannot attribute to a message (the `video_file` field does not exist
  anywhere in vendor/; the md5_N.mp4 shape proves nothing about ownership) and a test enshrines it.
  C2 measured: ALL 122 video messages have video_len absent, so 0 playable — total, not partial.
Ruling: C1 must be deleted or gated on the same size equality upstream uses. Accepting "the error path is
  unreachable today" is not a defence: shipping a branch that will silently mislabel someone's video, with a
  test blessing it, is exactly the failure the brief forbids. — cost if wrong: none; a dead branch goes away.
Ruling: C2 is fixed at the root, in our own wrapper — add `live_media_file` to vyra_live.py resolving the
  video path via core._video_hardlink() + core.video_file_path, keeping upstream's size-equality guard, and
  fall back to the current read_history probe only when the size check passes there too.
  — cost if wrong: a thin extra dispatch tool; the alternative is a page where video never works.
Ruling: I5 is real — the page shows 出错了 for video_missing/image_missing and the test asserts that generic
  title. report.js must have explicit entries for image_missing / video_missing / target_not_found /
  not_archived, and the test must assert those specific titles, not the generic one.
  — cost if wrong: users see "出错了" instead of a sentence they can act on.
Ruling: I4 — narrow the envelope.js change instead of accepting it as-is: a carried error_code wins only over
  err.code === 'tool_error' and never over a CLIENT_CODE_DETAIL entry with a readable detail; a carried
  tool_error/internal_error must not drop its suggestion. Also fix the inverted justification comment.
  — cost if wrong: two silent degradations of the §8 contract that nobody would notice until a user could
  not understand an error.

Task 6: C2 ARBITRATION — the reviewer and the implementer disagreed on the facts. I arbitrated directly with
  the sidecar's own tool (`live_media_index {kind:'video'}`, run under the same uv interpreter the plugin uses):
    ok=True items=55; scanned={tables_total:93, tables_queried:93, tables_failed:0, rows:55, videos:55,
    skipped:67}; total=55 totalExact=True. Sample items carry talker/localId/time/md5/file/size.
  My own raw probe over _cache["tables"] returned "tables: 1, video messages: 0" — my probe was WRONG (the
  table map is not the shape I assumed), not the product.
Ruling: the IMPLEMENTER's measurement stands and the reviewer's C2 is REJECTED as stated: 55 videos resolve and
  are playable; the other 67 are messages whose file is genuinely not on disk, which is the honest failure the
  page now describes. C2's premise ("0 playable") is disproven, so `live_media_file` is NOT added — adding it
  would widen attach_video's size-equality guard (the only message<->file evidence) to fix nothing.
  — cost if wrong: videos whose file IS on disk but was skipped would show video_missing; the skipped counter
  (67) is visible in the index, so this is observable rather than silent.
Ruling: my instruction to add `live_media_file` is WITHDRAWN on this evidence. Good on the implementer for
  pushing back with measurements instead of complying.

Task 6: fix round 1/5 (C1, I3, I4, I5, all minors, stat/fstat shadowing addressed; commit bf67d07; 161/161)
  Verified: 55 videos play, 67 genuinely absent from disk (31 no hardlink row, 36 no md5 attribute at all),
  0 size mismatches, 0 unreadable; totalExact holds. Path-traversal re-checked with 18 hostile inputs, all
  contained; oversized talker/account rejected bad_args with no path leak.
Task 6: complete (commits 715ad77..bf67d07, review clean; 3 accepted-by-ruling items, 1 cosmetic)
Ruling (ACCEPT): for stage:'media' the code-table suggestion wins and the sidecar's own line is preserved
  in `suggestion_original`. Reason: for images the sidecar's line names a CLI the DSH user does not have
  ("wechat-mcp.exe --image-key"), so the code table's instruction is the more actionable one; and the
  original text is still on the wire, asserted. — cost if wrong: a user reads a slightly more generic hint
  than the sidecar offered; nothing is lost from the response.
Ruling (ACCEPT): `suggestion_original` / `suggestion_generic` joining ENVELOPE_KEYS. It widens the wire
  format, but `isErrorEnvelope` still gates on the original five, so no behaviour depends on them, and they
  are what make the ruling above auditable by the page. — cost if wrong: two extra fields in error payloads.
Ruling (ACCEPT, document): bucket A of skipped videos (36 messages with no literal `md5=` attribute) can
  never resolve because `wechat_core._video_meta` requires that attribute. vendor/ is frozen; widening it
  would mean guessing which of newmd5/rawmd5/originsourcemd5 identifies the local file, with no size check
  to confirm — exactly the "unverified bytes" defect just removed. Leave the ceiling and surface skipped.
  — cost if wrong: 36 videos show "本机没有这段视频" though a torrent of md5-ish attributes exists.

Task 7: verified sidecar facts
FACT: transcribe_voice takes { talker, local_id, ts } and is ALREADY bound + account-scoped in
  vyra_sidecar.py. Failure codes: voice_unavailable (no audio for that message — old data is permanently
  gone), env_not_ready / asr_unavailable (model or deps missing).
FACT: wechat_voice_model { action: 'status' | 'download' } -> { ok, deps, model_dir, hint, download } where
  download carries the background job state. Download runs in a daemon thread; poll 'status'.
FACT: search_messages supports keyword + optional talker/since/until/limit/offset and returns a payload with
  messages + count. read_history supports before_ts for older pages (already wired in data.js).
Ruling: sending is dry_run by default and needs an explicit second confirmation; the confirmation must be a
  separate click (not the same button toggling), because a真发 steals the foreground. — cost if wrong: an
  accidental message to a real contact.

Task 7: DONE (commit b3918ba; 214/214 incl. bundle gate; +28 chat-ops, +11 composer, +14 data)
Ruling: accept sendPreview throwing on failure instead of returning {ok:false}. The project rule is "failure
  must throw, never be presented as data"; the brief's {ok, result} shape is a convenience, not a licence to
  return a failure as a value. Page code already catches. — cost if wrong: a caller expecting an ok:false
  value gets an exception; all current callers catch.
Task 7: deferred to acceptance — voice transcription progress, transcript rendering, and jump-scroll/
  highlight cannot be proven by the stub. Pure decision helpers are unit-tested; the visual half needs the
  real machine. Recorded so acceptance covers them explicitly.

Task 7: review — most probes were commentary; I verified the substantive ones myself.
CONFIRMED BUG: jumpToDay starts at `before = start + 86400` and walks backwards page by page. A page whose
  messages ALL fall after the target day returns firstAtOrAfter === null, so the loop sets cursor = page.cursor
  and continues — correct in principle, but when a conversation has a dense recent history the first pages
  are entirely "after the day", so jumping to an old date burns JUMP_MAX_PAGES pages before either finding it
  or giving up. The reviewer could not prove the failure count; I should verify with a table test.
CONFIRMED (reachable? no): firstAtOrAfter with a NaN time picks the NaN row. data.js rejects non-finite ts, so
  this is defence-in-depth only — fix it cheaply anyway, a helper contract that is wrong is a trap.
Ruling: the "can a message be sent without a preview?" question is the one that matters and the reviewer
  found the empty-preview path CLOSED (confirmable false, confirm() re-checks previewMatches). Accept.
  But it also found sendPreview accepts an incoming `dry_run:false` as a successful preview without complaint.
  That is a real integrity gap: a broken/misbehaving sidecar could report it sent when the page said preview.
  Ruling: sendPreview must verify the answer actually says dry_run:true, and treat anything else as an error.
  — cost if wrong: a preview that silently sent would be reported as "预览（还没发出去）", the exact
  deception the two-step design exists to prevent.

Task 7: fix round 1/5 (I1, I2, I3 addressed; commit 4157a81; 224/224; mutation-verified both ways)
Task 7: re-review found 2 Important IN the fix: (a) once the doubled window clamps to start+1, the loop
  re-requests the SAME window for 9 of 12 rounds (before_ts identical) — the test only asserts <=, so it
  misses it; (b) the early return (hasMore false) labels "那天之前没有消息了" even when the day is merely
  older than the loaded window, which is the dishonest copy I2 was meant to remove.
Ruling: (a) must terminate as soon as the next window is not strictly earlier than the current one. A loop
  that repeats an identical request is not bounded searching, it is spinning, and it burns 9 real sidecar
  queries per attempt. — cost if wrong: an old date returns "没找到" sooner; it already could not succeed.
Ruling: (b) the early-return path must also carry searchedFrom and use the same "从哪天起往回翻了 N 次" copy as
  the exhausted path, so the page never claims more than it knows. — cost if wrong: a user is told the chat
  starts after that day when it merely predates the window.
Ruling: the reviewer's Minor 2 (fetchPage injected, real path dead) is real but plumbing; fix it by having
  jumpToDay default to the real history call rather than requiring injection. Do not add a new api export
  for a test. — cost if wrong: one more wiring step in the page.

Task 7: fix round 2/5 (I4, I5, fetchPage minor addressed; commit 2f68624; 228/228; mutation-verified both ways)
Task 7: complete (commits bf67d07..2f68624, review clean)
Task 7: accepted — JUMP_MAX_PAGES is now effectively unreachable for any pager that advances (clamp +
  strict-decrease converges in <=3 rounds). It stays as defence against a pager that does not advance.
  — cost if wrong: a genuinely huge history needs more rounds; the cap only bites on pathological input.
Task 7: deferred to acceptance — transcript rendering, download progress, scroll+highlight.

Task 8: scope note
Ruling: this task also extracts the generic account bar + conversation list from pages/chat into
  src/live/components/, because 4 of the remaining pages need the same chrome and copying it 4 times is how
  a codebase rots. The chat page must keep working (its smoke assertions stay green) and must be left with
  only its own responsibility (message stream + composer).
  — cost if wrong: a refactor inside a feature task; mitigated by the existing 228-test gate, including the
  render smoke that proves the chat page still draws.
FACT (Task 3): `live_contacts` returns { ok, contacts:[{talker,name,remark,alias,type,isFriend,memberCount,
  memberCountKnown,basis}], counts:{friend,group,official,former_friend,blocked} }. Types are exactly those
  five. memberCount is null for non-groups.
FACT: reply policy lives in the existing settings RPC ops `policy` / `policy.save` (index.js), not in the
  Live RPC. The contacts page must call those, and report.js wording must match the settings page labels.

Task 8: DONE (commits 9435ead, 9f5a58b, 794c16e; 268/268 incl. bundle gate)
Ruling: accept "0 + memberCountKnown:false is shown as unknown, not 0". A group whose member count we
  cannot read and a group with zero members are indistinguishable from the data we have; showing "0 人" would
  assert something we do not know. — cost if wrong: an (impossible in practice) empty group shows no count.
Ruling: accept policy.save whole-overwrite (same as the existing settings page). Two editors racing can lose
  a write; that is pre-existing behaviour and out of this task's scope, but it is now RECORDED as a known
  limitation rather than discovered later. — cost if wrong: a concurrent policy edit in settings + contacts
  loses one; single-user desktop, low probability.
Ruling: the jump handoff (navigate.js one-shot target) is only half-provable in the render stub; accept with
  an explicit real-machine acceptance item ("通讯录 → 看聊天 → 落在该会话" and "→ 看朋友圈 → 按作者筛选").
  — cost if wrong: a jump that does not land; caught at acceptance, cheap to fix.

Task 8: review round 1 — pure layer good (mutations bite), policy reuses settings RPC. Not approved:
  C1 per-row tier missing (the whole point of moving policy into contacts) while the report claims it done;
  I7 A-Z index is headings only, no navigation; I8 sticky headers cannot stick in the flex layout;
  I2 chip counts vs list can disagree; I3 re-saving after 不在名单里 wipes kickwords/cooldown;
  I4 failure-as-permanent-loading not covered by any assertion; I6 byClass switched to walk(), weakening
  every assertion it touches (which is how the a11y regression and mutation 3 stayed green).
Ruling: C1, I7, I8, I2, I3 are in scope and blocking. C1 first because a feature that exists only after
  opening 100 people one at a time is not the feature. — cost if wrong: extra work in a page task.
Ruling: I6 must be fixed by restoring rendered-tree assertions rather than walk() re-evaluation, and the
  chat smoke must regain an assertion for the selected-row styling that the aria-current removal lost.
  A test that re-renders a second tree proves the tree, not the screen. — cost if wrong: slower smoke; worth it.
Ruling: I2 — the page must not mix server counts with rows-in-hand. Since data.js reads the whole book, chips
  and list must come from the same array; the count-only `counts` may still be used ONLY if the list is also
  complete. — cost if wrong: a chip says 812 and shows 40.
Ruling: I3 — 不在名单里 must not silently remint defaults. Keep the removed peer and restore it verbatim.
  — cost if wrong: a user loses their keyword trigger by tapping around.
Ruling: 批量导出联系人 (spec §5.5, absent here) — NOT counted against this task: it belongs to the export
  task (Task 14) and I am recording it there. Adding a half export control to a contacts page would duplicate
  Task 14's task/record machinery. — cost if wrong: export of contacts lands one task later.

Task 8: fix round 1/5 (C1, I2, I3, I4, I6, I7, I8 + cheap items addressed; commit fa9e33f; 275/275)
Task 8: deferred to real-machine acceptance — (a) the 不在名单里 -> re-pick round trip (the stub loses
  mounted ref writes, so the injected mutation stays green), (b) real sticky behaviour of the letter headers.
  Both are visual/stateful, both are cheap to check by hand, neither can be proven in this harness.

Task 8: re-review — 8/8 addressed, 11/13 mutations red. The one GREEN mutation (page restore: -> null) is the
  I3 round trip. The implementer declared it unprovable; the reviewer PROVED it IS provable and that, when
  driven, the second policy.save carried the pre-delete snapshot (stale rules) instead of the post-save state.
Ruling: the "unprovable" declaration was false, and skipping the test on that premise hid a reachable
  stale-snapshot save. Required: write the test; if it exposes the stale-snapshot bug, fix the page so the
  second save is based on the rules the first save returned (not the pre-delete snapshot).
  — cost if wrong: tapping around 不在名单里 can still write defaults; the test is what makes it observable.
Ruling: also close the reducible gaps the reviewer named: style-scan must include shell/pages.js and
  shell/registry.js; add the post-save chip refresh assertion; correct the comment drift.
  — cost if wrong: two style gaps and one comment that mislead the next page task.
Ruling: accept the `.wl-row[data-selected]` bar now applying to chat rows too — it is a deliberate shared-row
  style and the chat page's own selected treatment remains (asserted). — cost if wrong: a slightly different
  selected look in chat; cosmetic and consistent.

Task 8: fix round 2/5 — the fixer ended without committing; I verified its work and committed it myself as 7bb5d77.
  It fixed the stale-snapshot save (render reads `state`, async reads `latest`), added the round-trip test
  ("不在名单里 -> 再选一档" same session: trigger/keywords/cooldown_seconds preserved, nobody dropped), and
  documented honestly that the stub cannot drive `restore` (the pure-function test pins that branch while the
  page test pins the payload). Style scan already covers pages/components/shell + report.js — my earlier
  "not fixed" read was WRONG; I corrected it before acting on it.
Task 8: complete (commits 2f68624..7bb5d77, review clean after 2 rounds)
Task 8: deferred to real-machine acceptance — real sticky behaviour; the visual round trip under real React.

Task 9: implemented by impl-task-9 (11fba9d, 344 tests). Review by review-task-9 -> needs_revision, 8 findings.
Task 9: I REJECTED the reviewer's C1 (blocker). It claimed data.js's delete root is one account level short of
  media.js's write root. Probed: mediaRoot('wxid_me') = <live-cache>/wxid_me/media and the write file is
  <...>/wxid_me/media/wxid_a/<key>.png — both derive from join(liveCacheDir(account), 'media'), identical.
  There is no missing level; <liveCacheDir> already carries the account.
  C1 did contain a REAL narrower bug: createData's injected mediaDir is used AS the media root while
  createMedia's injected cache.root gets MEDIA_DIR joined on, so tests planting caches prove nothing about
  production. That is being fixed, plus a resolve->delete end-to-end test.
Task 9: accepted C2 (incomplete+0 items renders an empty FailureReport), C3 (deleteMedia hardcodes kind:'image'
  so video deletes always report failure as success), C4 (containment checked on string path, junction escapes),
  C5 (safeName not injective: wxid/a and wxid_a share a dir), C6 (account switch does not requery),
  C7 (three tests that cannot fail for the right reason), C8 (page re-implements failure vocabulary, losing
  the stage==='media' branch so a running WeChat can be reported as 没运行).
Task 9: reviewer confirmed time-range is correct (00:00:00/23:59:59 closed, 30 days x 24h, custom reversed,
  leap year, 4 timezones byte-identical) and that path traversal attempts are rejected (removed:false).
Task 9: time-range-probe.mjs STAYS - two tests spawn it as a cross-timezone oracle.
Task 10: dispatched (impl-task-10). User ruled: moments images render when already on disk, honest 「未缓存」
  placeholder otherwise; no network fetching, no new decryption branch.
Task 16: verified ctx.agents / sessionController are already injected and used (index.js:533-642) - no new plumbing.

Task 9: fix committed 72bc87a (17 files). npm test 382/382, bundle consistent. Re-review dispatched (scoped).
Task 9: I REJECTED the fixer's concern #2 ("sidecar gives image-key failures stage=live, so the page says 没运行").
  Probed: vyra_image._fail() always emits stage:"media" (vyra_image.py:19-20); media.js's failureOf reads
  envelope.stage; envelope.js:195 preserves a carried stage; envelopeFromError on that shape returns
  {error_code: env_not_ready, stage: media, suggestion: <code table>, suggestion_original: <key text>}.
  So the page CAN tell "key not ready" from "WeChat not running". No vendor change needed. Ledger corrected.
Task 10: implemented by impl-task-10 (a024a0f) + wiring hunks in 72bc87a. sns 22/22; whole suite 382/382.
  Parallel-file conflict was real and is resolved: fix-task-9 committed impl-task-10's hunks deliberately.
  I verified sns.timeline / sns.usernames are present in data.js and rpc.js on HEAD.
Task 10: two traps the implementer found and fixed — a block comment touching a non-exported `function`
  turns a component into a single call; and a page component named the same as an imported helper made the
  friend list permanently empty. Both are exactly the class of bug the render stub cannot see.

Task 10: review-task-10 -> needs_revision (C1 high: page dropped posts without counting, so parse failures
  rendered as 没有朋友圈; C2/C4: the two named traps had no test that fails when reintroduced; C3 high:
  account-null was checked BEFORE status==='error', so EVERY real failure rendered as 还没有账号; C5: the
  "single upgrade point" was fiction — vyra_sns.py promised {cached,file} while consumers read src;
  C6 likes de-duped by nickname; C7 two files coupled through the display string 未命名; C8 a pinned-clock test).
Task 10: fix 7a64b78, 389/389 tests. judge_media field unified on `src` across docstring, normalizeMedia, MediaTile.
  Three page behaviours the render stub cannot see (page-side dropped folded into skipped, first-page append,
  the 未命名 literal) are guarded by source-level gates, each proven red by reintroduction.
Task 9: re-review raised R1 [blocker]: "useResetOnAccount sits before a conditional early return in
  useMediaStream, so real React throws". I checked it and it is NOT true: every hook in useMediaStream is
  called unconditionally at function-body depth (useState x2, useRefState, useResetOnAccount, useEffect), and
  the `return undefined` the reviewer cited is INSIDE the useEffect callback (depth 3), not in the hook path.
  The only body-level return is the final return object, after all hooks. useResetOnAccount itself holds one
  unconditional useRefState. Ruled not-a-bug; the fixer is asked only to add a cheap source-level guard so the
  invariant cannot rot, and to not "fix" working code.

Task 9: R1 CLOSED as not-a-bug (5a9998e adds only a guard test). I rejected it on reading; fix-task-9c then
  proved it independently with a REAL React 18 render (react/react-dom/jsdom in %TEMP%, outside the repo):
  account null -> 'wxid_me' rendered fine, hook counts 2 and 2, and a deliberately broken control copy did throw
  "Rendered more hooks than during the previous render" - so the harness was not blind. useMediaStream is
  byte-identical (zero diff in src/). No other component in src/live/ has a top-level return before a hook.
Task 9: LESSON worth keeping - neither render stub can ever catch a hook-order fault, because both
  (resources-page.mjs:261, chat-page.mjs:308/354) reset internals.cursor=0 on every renderOnce(), so hook-count
  drift is unrepresentable by construction. Findings in that class need a real render or a source-level guard.
Task 9: the guard is now resources-hooks.test.js; its author documented getting it wrong three times
  (braceless `if (...) return` invisible to a line-based depth counter, a regex false-positive on useCallback's
  own return, and a nested-body depth bug) - honest, and it pins order in one function, not React semantics.
Task 9: COMPLETE (11fba9d + 72bc87a + 5a9998e). Deferred to real-machine acceptance: delete-a-tile removing it
  on screen, the viewer body, and the four empty states as real pixels.

TASK 13 + TASK 12-REVIEW CRASHED. Recorded 18:10.
  impl-task-13 and review-task-12 had both finished their first commits/analysis when they died with no message.
  What survived:
  - Task 13: 1fb63c0 committed the pure logic (lib/live/footprint.js + 19 passing tests). The sidecar
    live_footprint, rpc.js's footprint.get, and footprint-data.js were left UNCOMMITTED and are good
    (vyra_live_smoke.py prints OK including live_footprint; DISPATCH really registers it at vyra_live.py:1919).
    Missing: the page, api.js wrapper, styles, npm run build:client, rpc.test.js cases for footprint.get
    (there are ZERO), a vyra_live_footprint_test.py (does not exist), and a page render smoke.
  - Task 12 review: left 4 probe files AND left a mutation in the source: reports.js:417 had been changed to
    `if (false)` where the yearList timeout timer is armed. That disabled the timeout entirely, so the
    "扫描超时降级" test (reports.test.js:179) waited forever on a never-settling promise and the WHOLE SUITE
    HUNG - my first two full runs looked "stuck with no output" for 8+ minutes because of this.
  Cleanup I did: deleted the 4 probes, restored reports.js from HEAD (git diff confirmed only that one hunk
  differed, so no real work was lost), and npm test went 495/495 with the bundle consistent.
  LESSON: a crashed reviewer can leave the tree worse than dirty - it can leave disabled code that still
  compiles and a suite that hangs instead of fails. Check `git diff` against HEAD for suspicious no-op
  conditions (if (false), if (0)) before trusting any "tests hang" symptom.
  Dispatched: impl-task-13b (finish footprint page) and review-task-12b (fresh Task 12 review).
  Both briefed to never touch each other's files and to restore every mutation.

DECISION (user, 18:55): the annual-report word cloud uses the CONSERVATIVE route. Only phrases that
  recur as whole messages, or that sit next to common function words, are admitted. A sparse cloud is
  preferred over a cloud containing non-words. The user explicitly rejected: raw n-gram without
  segmentation, a user-supplied keyword list, and dropping the cloud entirely.
fix-task-12: reported 0 of 8 findings fixed and did NOT commit a heuristic it could not prove. It
  reproduced C1 exactly (天天气 replaces 天气/不错) and failed to find a rule over 6 corpora x ~20
  iterations that suppresses non-words without killing real words (周末去爬山, 晚安, 生日, 天开会 each
  regressed in one direction or the other). It reverted vendor/wechat/vyra_live.py rather than ship
  something unproven. I verified: tree clean, vyra_live.py byte-identical to HEAD, 503/503.
  RULING: that was the right call. A heuristic that cannot be stated and tested is worse than a sparse
  cloud; and the honest report cost one round, whereas a plausible-looking word list would have cost a
  round anyway plus a shipped defect.
Task 13: review-task-13 -> needs_revision. 26 mutations; 24 went red where claimed, 2 survived:
  - S1: the sidecar's column-order guard is a static substring check AND main() exits 0 on failure, so
    the original db_error bug can come back with the gate green (C3 high).
  - X1: a bogus var(--dsw-alias-not-a-real-token) survives the token check (C7 low).
  C1 [blocker]: MentionsBlock reads view.atAll as objects while the facade hands arrays, so the
    「另有 N 条 @ 了全体成员」 line can NEVER render (allTotal is NaN); the smoke hid it by feeding the
    object shape. C2/C6: mention-all matched by whole-string equality and a bare substring, so
    「@全体成员们 开会」 counts BOTH as atAll and as a person. C4: stripSenderPrefix never receives names
    on the page path, so 「Tom: 我也去」 keeps its prefix. C5: the separator excludes \r, so CRLF leaves
    the prefix in. C8: the brief's own first assertion is red against the implementation.

TASK 16 BUILD GUARD — I rejected the whole approach and rewrote it (351538e). Recorded 20:45.
  fix-task-16 reported 0 findings fixed and refused to ship. RULING: right call, and it found a gap the
  reviewer missed — `import fs from 'node:fs'` becomes `var node_fs_default = {}` in the bundle, not
  `undefined`, so even "it will throw when used" does not hold for default imports.
  I reproduced C1 myself: injecting `void randomUUID` as the first statement of buildScopePrompt's body
  gave "client.js written (531.6 KiB), exit 0, 1 occurrence, 0 declarations".
  THE FIX: moved buildScopePrompt / quoteData / sessionTitle + constants into lib/live/scope-prompt.js,
  which has ZERO node imports. The page imports it (so preview and delivery are still one implementation),
  agent.js imports it too and keeps only createAgentBridge + randomUUID. Both options the reviewer offered
  were wrong as stated: (a) works differently for named vs default imports on esbuild 0.28.2, and (b)
  "just delete the plugin" makes the build fail with a misleading "No matching export" from the fallback
  empty module. The real move was to remove the NEED for a transform.
  The build now does no transform at all; it only CHECKS the bundle: any `node:` specifier, or any
  reference to a Node-only binding with no declaration, fails the build. My first version of that check
  counted bare names and false-positived on CSS `position: relative` and the wrapper's own
  `factory(require)` — and my second version only matched `name(` so `void randomUUID` slipped through.
  Both are recorded in the code comments; the third version matches references, not calls.
  test/live/build-guard.test.js pins it: clean passes, injected bare reference FAILS with the name
  printed, restore passes. Verified all three states by hand before writing the test.
  Also fixed C3 (listSessions only accepted row.sessionId, but this DSH's `list(): Agent[]` has only
  `id` — so every row was filtered out and it returned an empty list claiming available: true) and C6
  (rename timeout was swallowed; onHandle now fires right after create so a timed-out session is owned).
  npm test was 571 pass / 2 fail at this point; both failures are fix-task-14's in-flight export.js
  work (C3 done-snapshot tests), not mine.

Task 14: review -> needs_revision. C1 was the worst kind: the time range was DECORATIVE - the page handed it to
  the preview only, start() never carried since/until, so choosing 「今天」 exported the ENTIRE history and the
  task still reported done with a real file on disk. Worse than an empty file. Also C2: dedup was per-task only,
  so two tasks exporting conversations that normalise to the same name overwrote each other silently.
  Fix e8c70fb, 579/579, 19 of 20 mutations red; the 20th was proven semantically equivalent and recorded as
  such rather than faked.
Task 15: implemented 09f08a0 (626/626). Review -> needs_revision.
  C1 is a DESIGN flaw: load's target dir IS the dir create backed up from, so loading your own backup reports
  added:0 and does nothing - and a user who clears the cache then loads an older backup silently sits on stale
  files. C2: startCreate ran createBackup synchronously, so the task was already done when it returned and the
  cancel button (only rendered for state==='running') was unreachable; the cancel test asserted
  ['cancelled','done'].includes(state), so disabling cancel kept 40/40 green.
  What held under real runs: every block-granularity truncation and gzip cut at 99/90/75/50% produced
  backup_corrupt with a reason; 18 zip-slip spellings refused; A->B load refused; double load added:0.
Task 16: COMPLETE (b0cb5b3). C4/C5/C7/C8 done, 625/625. It also found a race I introduced: build-guard.test.js
  injects into scope-prompt.js and rebuilds client.js while ai-page.mjs imports them - red 3/3, looking
  exactly like "someone edited src/". Both now share test/live/shared-artifact-lock.mjs.
Task 17: dispatched (settings four tabs + liveCacheDir segment discipline + .gitattributes for client.js +
  isPageId guard + README + 0.9.0).

FINAL REVIEW (review-final) -> needs_revision, 10 findings. The best of the eight review rounds: it walked the
  REAL browser graph (entry.js PLUS every src/live/pages/*/index.js, which build-client.mjs attaches as a virtual
  module a plain entry.js walk cannot see) - 66 modules, 9 pure lib/live modules reachable, none imports node:*.
  So the build guard is now defending a boundary that is structural, not merely policed.
  C7 was the one that mattered most: DEFAULT_PAGE was 'profile', src/live/pages/ had no profile/ directory, so a
  fresh install with no live-ui.json opened on 「页面「profile」不在这个版本里」. I verified the render path
  myself (app.js:63 active=DEFAULT_PAGE, :110 pageById(active).Component undefined -> :111 MissingPage) before
  believing it. The plan had explicitly scoped 、用户画像 as browse-and-edit only, and it was skipped.
  C5 was a naming lie: the sidecar docstring says 「word 就是原样发过的那一整句…它不是词频」, yet two pages drew
  it as a cloud labelled 高频词 with a size scale. The data was honest; the LABEL was not.
fix-final: landed C7, C1, C2, C3 (0deb87d, c999666, 69c381c, 0e66472) and stopped at 666/671, correctly:
  making profile the default page meant every page smoke now actually MOUNTS it, distill.list had no fixture,
  and stale replies landed in the next case's slots. It diagnosed the fix (claim stamp + full 30 rounds + empty
  distill.list fixture) and proved it on one harness, then judged the other three need a shared render-harness.mjs
  rather than four sets of per-file edits. That is the right call and exactly the kind of thing a final review is
  for: a page smoke that was never mounting the default page was not testing what a user sees.
  Also worth recording: 路由：失败的状态码 passes alone (59/59) and fails combined - cross-file pollution, being
  traced now rather than retried.
