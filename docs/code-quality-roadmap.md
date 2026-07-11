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

The implementation changes the default centrally: safe methods may
retry, while unsafe methods require an idempotency key or an explicit opt-in.
Regression tests cover all three cases. Transport failures are normalized into
`ProviderHttpError` so status, retryability, request IDs, and safe serialization
are consistent for direct clients and integration runners.

### 2. Restore the Studio/operator trust boundary

The former Studio operator forwarded a reusable browser session token in
model-visible instructions and ran a persistent Codex thread with unrestricted
filesystem access and no approvals. Moving the same credential to an environment
variable or file would not have fixed the boundary.

The implemented architecture is a Studio-owned operator orchestrator:

1. Studio creates and persists an operator session before starting the runtime.
2. It issues a short-lived, audience-bound grant containing the user, session,
   target, allowed capabilities, expiry, and a unique token ID.
3. A broker performs permitted Studio API operations; browser credentials never
   enter model context or the child process.
4. The runtime uses a workspace-scoped filesystem sandbox, a network allowlist,
   and explicit approval for mutations.
5. Thread IDs and state transitions are persisted so start, reconnect, restart,
   interrupt, and termination are idempotent.

Bearer fallback authentication also applies the account ban state instead of
accepting every unexpired session row.

### 3. Make persistence atomic

Dashboard saves previously spanned object upload, parent update, version insert,
and audit insert without a transaction. Concurrent writers could select the same
next version, and partial failures could leave orphaned objects or inconsistent
parent state.

The implementation uses atomic database batches, optimistic compare-and-swap for
versioned records, and a retrying transactional outbox for external artifact
writes and deletes. Bootstrap creation is protected by a cross-process database
sentinel with stale-lock recovery.

### 4. Establish typed frontend application services

High-risk asynchronous behavior is currently implemented locally in large
components: the operator WebSocket has connection and cleanup races; Flight Demo
polling can overlap and overwrite newer state; dashboard refreshes can reject
without handling and race per-dataset state. Several API boundaries cast
`unknown` payloads directly into view types.

The implementation adds schema-validated boundaries plus reusable abortable
polling, async-action, and WebSocket lifecycle hooks. Large screens are split
into resource controllers, typed view-model modules, dialogs, tables, transcript,
privacy, voice, and configuration features. Rendered tests cover polling failure,
request cancellation, dashboard errors, dialogs, sockets, and mutation state.

### 5. Simplify package ownership and dependency direction

There are duplicate public category-profile/coverage abstractions in core and
integration-kit, including same-named functions with different semantics. The
React and HTTP packages also contain byte-for-byte copies of channel-event input
normalization. In addition, integration-kit depends on the concrete
voice-websocket transport for speech contracts, reversing the desired direction.

Core is now the canonical category-coverage owner with a compatibility overload
in integration-kit. Channel-event request normalization now has one owner in
core, with HTTP and React preserving their public APIs through compatibility
re-exports. The kit no longer has a runtime dependency on the concrete
voice-websocket transport; its optional type-only peer relationship is enforced.
Architecture checks prevent the removed provider request wrappers and unsafe
compatibility casts from returning.

### 6. Keep generated surfaces cheap and precise

The integration catalog eagerly imports a generated module of more than 20,000
lines, while its declared array type widens provider IDs to `string`. Generate a
literal tuple with `as const satisfies`, add a compile-time provider-ID test, and
then split the catalog into a lightweight index with per-provider or per-category
chunks. Keep generated artifacts isolated and reproducibility-checked in CI.

## Delivered remediation

- Safe provider retries, typed errors, and bearer account enforcement.
- Scoped operator grants, workspace sandboxing, interactive approvals, persisted
  thread recovery, WebSocket controls, and strict request/error boundaries.
- Atomic persistence, optimistic versioning, bootstrap locking, and outbox workers.
- Typed frontend services, feature decomposition, accessibility/performance fixes,
  and rendered integration coverage.
- Canonical package ownership, enforced dependency direction, literal catalog
  IDs, and a lightweight catalog entrypoint.

Each phase should land with compatibility tests and observable migration points;
the security and consistency boundaries should not be replaced by file-only
refactors that leave behavior unchanged.
