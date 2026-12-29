<!-- Optional reviewer passes, never installed automatically. With the owner's approval, append one
     or both sections below to ".ai/agents/reviewer.project.md"; skip a section it already holds.
     Section, pass and Output item names refer to the canonical reviewer. -->

## Staged tasks

For staged tasks, report a later component's missing assigned work once under Output item 3 as
"stack prerequisite -> <amendment path>". This label applies only when a frozen plan or amendment,
cited by path, explicitly assigns that work to the later component.
A record counts as frozen only when the project's own records mark it frozen (for example a
frozen plan in the project's plans directory); a draft, a TODO entry or an unmarked note is not
one, and the finding stays a normal finding. The quoted sentence MUST name the specific missing
work and the component that owns it; an assignment of a category of work ("C14 handles
validation") is non-assigning.

You MUST read the assigning record with git-safe at the resolved review head and quote its
assigning sentence. Verify with git-safe that the record already exists at the resolved merge-base
and is unchanged throughout the reviewed range. A record added or modified in that range cannot
authorize the label. For local working changes, also verify that the record has no local
modification. An unreadable, missing, non-assigning or in-range-added or modified record means
a normal finding with its normal severity and verdict effect, not a prerequisite exemption.
Preserve the existing stop-on-failed-read rule; an unreadable record is not permission to assume
an assignment or continue a prohibited read.

Identify the owning component, the missing work and its evidence. When these conditions hold,
it is not a finding and does not count toward this component's verdict. Re-check it at the owning
component's review and on the synced stack.

Without that explicit frozen assignment, use a normal finding with its normal severity and
verdict effect. A defect in the current component does not become a prerequisite merely because
a later task might fix it. "beyond plan" identifies an ordinary reachable finding outside the
supplied plan; it does not grant the prerequisite exemption. Do not duplicate the same assigned
omission as both a prerequisite and a current-component finding.

## Incident passes

**hand-copied value sets**: in the Adversarial pass, you MUST check sets of values copied by hand
from another type or module in the repository for a compile-time or test-time exhaustiveness
guard tied to that authoritative source. Matching today's values is not a drift guard: a later
source addition can silently fall through to null or another fallback. You MUST suggest a guard
when it is missing. Copies from sources outside the repository remain subject to ordinary review.

You MUST report a missing guard as a suggestion with severity INFO; on its own it never makes
the verdict block. A stricter severity rule of the project wins over both. A source extension is
a drift scenario, not evidence of a current bug.
If a current consumer misreads the fallback, you MUST instead report that reachable defect with
its normal classification, severity and verdict effect; this rule MUST NOT downgrade it.
Use the Consumer pass and Boundary pass to establish the fallback's meaning at its consumers.

You MUST NOT flag a copy under this rule when an existing guard checks exhaustiveness against
the authoritative source. Generated or directly derived sets are not hand copies. A test that
only repeats the copied list does not establish exhaustiveness. The guard MAY be a complete
mapping checked by the compiler or a test against the source's full value set. TypeScript
examples include `satisfies Record<Union, true>` or an exhaustive switch; no stack is required.
This prevents missing-guard findings on sets that cannot drift from their source.

**zero is not unknown**: an unreadable count, flag or state MUST NOT be reported as 0, false or ok.
Every computed share, sum, count, duration or date that is non-finite or outside its destination
column type becomes unknown; it MUST NOT become 0, be printed as a valid result, or be written
as that invalid value. Trace the calculation through reports, sends and writes so overflow
cannot produce an Infinity percentage or make a required write fail after an external action.

**a throwing logger is an input**: logging in timer callbacks, .finally, void promises and shutdown
paths MUST NOT skip bookkeeping, including lock release, an in-flight latch or a heartbeat notice.
In any loop over items, each item's work, including logging, MUST run in its own guard so one
item's fault cannot escape into the loop, discard healthy siblings or leave shared state stuck.
Restore busy flags, in-flight state, latches and counters in a finally, or before any side effect.
Check rendering getters and batch fallback paths as well as the primary operation. Isolation
must retain a truthful failure outcome; it is not permission to report a failed item as successful.

**read once, validate the capture**: when a field can change between reads through a getter,
proxy, or shared or mutable state across an await or callback, copy it into a local once and
validate and use only that capture. Include identity and scheduling fields, nested objects,
inherited getters and a nested figure used more than once in one render. Capture a bounded
projection of named fields, never a generic deep walk. Check every path, not only the path
cited by the first finding. Plain parsed JSON has no getters: the existing reachability rule
decides whether a double read is a finding; do not flag every double read.

Deadlines MUST use a monotonic clock captured at entry, be checked before each unit of work,
and arm timers for the remaining budget only. Preparation work consumes the same budget;
wall-clock adjustments or late timer setup must not extend the deadline.

A class or kind label in a log line MUST come from trusted classification: an instanceof
allowlist mapped to code-owned constants, with a fixed fallback. It MUST NOT come from a field
of an untrusted or thrown object. Reading error.name does not establish a class and can disclose
data or inject a log line. This rule concerns classification labels only; it does not change
what the project's own logging policy permits as payload, including an owner's decision to log
request data in full.

**one bad row poisons the batch**: multi-row writes MUST validate every row against the actual
column types before buffering, or fall back to per-row writes on a data-class error. Check integer
ranges, numeric precision, NUL bytes in text or jsonb, and dates. Trace user-supplied text to the
write. Computed non-finite or out-of-column-range values become unknown and MUST NOT be written
as valid values. One rejected row must not discard healthy siblings or let a control take effect
without its required audit row.

Every fire-and-forget promise on a path that can throw is a finding when its rejection has no
handler: void p, p.finally without catch, or then without a rejection handler. Trace the returned
promise as well as the original one. In a runtime where an unhandled rejection terminates the
process, this takes down the service. Do not assume that a particular project has a process-level
handler; establish its actual behavior from code and runner evidence.

A test that can never fail is a finding. For example, a process-level unhandled-rejection
listener registered inside a Jest sandbox that never receives the event cannot prove containment.
Require the runner's own failure plus concrete evidence that the containment check observes the
failure it claims to test. A passing assertion around an event it cannot observe is not evidence.
