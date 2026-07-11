# Code quality and architecture roadmap

This roadmap records the findings from a cross-cutting review of the SDK,
provider integrations, Studio, the operator runtime, frontend applications, and
the build/test setup. It deliberately separates urgent correctness work from
larger changes that require new architectural boundaries.

## Priorities

### 1. Make external side effects safe by default

The shared provider HTTP client applied its retry policy to every HTTP method.
For a mutation, a network failure after the provider accepted the request can
therefore repeat a ticket, message, handoff, or other side effect. Retry policy
belongs in the shared transport rather than in dozens of individual adapters.

The first implementation phase changes the default centrally: safe methods may
retry, while unsafe methods require an idempotency key or an explicit opt-in.
Regression tests cover all three cases. A follow-up should normalize transport
failures into `IntegrationError` so status, retryability, request IDs, and safe
serialization are consistent for direct clients and integration runners.

### 2. Restore the Studio/operator trust boundary

The Studio operator currently forwards a reusable browser session token in
model-visible instructions and runs a persistent Codex thread with unrestricted
filesystem access, network access, and no approvals. Moving the same credential
to an environment variable or file would not fix the boundary.

The target architecture is a Studio-owned operator orchestrator:

1. Studio creates and persists an operator session before starting the runtime.
2. It issues a short-lived, audience-bound grant containing the user, session,
   target, allowed capabilities, expiry, and a unique token ID.
3. A broker performs permitted Studio API operations; browser credentials never
   enter model context or the child process.
4. The runtime uses a workspace-scoped filesystem sandbox, a network allowlist,
   and explicit approval for mutations.
5. Thread IDs and state transitions are persisted so start, reconnect, restart,
   interrupt, and termination are idempotent.

As an immediate defense-in-depth fix, bearer fallback authentication now applies
the account ban state instead of accepting every unexpired session row.

### 3. Make persistence atomic

Dashboard saves currently span object upload, parent update, version insert, and
audit insert without a transaction. Concurrent writers can select the same next
version, and partial failures can leave orphaned objects or inconsistent parent
state. Operator messages, artifacts, deletes, and first-admin setup contain
similar multi-write invariants.

Introduce transaction-oriented repositories and optimistic compare-and-swap for
versioned records. External object storage and audit delivery should use a
transactional outbox with idempotent workers. Tests should inject a failure after
each step and exercise concurrent writers.

### 4. Establish typed frontend application services

High-risk asynchronous behavior is currently implemented locally in large
components: the operator WebSocket has connection and cleanup races; Flight Demo
polling can overlap and overwrite newer state; dashboard refreshes can reject
without handling and race per-dataset state. Several API boundaries cast
`unknown` payloads directly into view types.

Create a shared, schema-validated Studio API client plus reusable abortable query,
polling, async-action, and WebSocket lifecycle hooks. Migrate these flows before
splitting the 800–1,500 line components into feature controllers, typed view-model
modules, and presentational components. Add rendered integration tests for
reconnect, polling failure, dashboard races, dialogs, and primary mutations.

### 5. Simplify package ownership and dependency direction

There are duplicate public category-profile/coverage abstractions in core and
integration-kit, including same-named functions with different semantics. The
React and HTTP packages also contain byte-for-byte copies of channel-event input
normalization. In addition, integration-kit depends on the concrete
voice-websocket transport for speech contracts, reversing the desired direction.

Choose one domain owner for category coverage and shared channel-event
normalization, keeping compatibility re-exports during migration. Extract
transport-neutral voice contracts into core or a leaf dependency so concrete
transports depend inward. Add package-boundary checks to CI to prevent new cycles
and duplicated public sources of truth.

### 6. Keep generated surfaces cheap and precise

The integration catalog eagerly imports a generated module of more than 20,000
lines, while its declared array type widens provider IDs to `string`. Generate a
literal tuple with `as const satisfies`, add a compile-time provider-ID test, and
then split the catalog into a lightweight index with per-provider or per-category
chunks. Keep generated artifacts isolated and reproducibility-checked in CI.

## Delivery sequence

- Phase 1: safe provider retries and bearer account enforcement (this change).
- Phase 2: typed integration errors and schema-validated frontend service layer.
- Phase 3: scoped operator grants, API broker, sandbox policy, and persisted
  operator state machine.
- Phase 4: transactional repositories, optimistic versioning, and outbox workers.
- Phase 5: package-boundary consolidation, voice contract extraction, and catalog
  chunking.

Each phase should land with compatibility tests and observable migration points;
the security and consistency boundaries should not be replaced by file-only
refactors that leave behavior unchanged.
