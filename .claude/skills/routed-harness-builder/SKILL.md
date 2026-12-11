---
name: routed-harness-builder
description: Architecture and step-by-step implementation guide for building the TRP2 Week 1 Routed Harness using Pi, model routing, policy enforcement, cache-aware economics, fresh-context subtasks, and Harbor evaluation. Use when planning, implementing, debugging, or reviewing this project.
---

# Routed Harness Builder

## 1. Mission

Build an explainable, measurable, and controllable model-routing plugin for the Pi coding-agent runtime.

The fictional customer is Copperline, a payments company with 220 engineers.

The objective is to route LLM calls and independent subtasks to appropriate models and reasoning efforts while balancing:

- Task success and reliability.
- Model cost.
- Latency.
- Context integrity.
- Provider-specific caching behavior.
- Security and policy requirements.
- Engineer transparency.

The system must demonstrate that routing decisions are evidence-based.

A result showing that routing does not save money or that it reduces task success is acceptable if measured honestly.

Do not optimize for impressive architecture at the expense of correctness.

## 2. Core architectural principles

1. Pi remains responsible for the agent runtime, conversation history, tool execution, and context management.
2. Our plugin owns routing, signal collection, policy enforcement, cost estimation, and decision records.
3. Routing engines recommend; policy determines what is permitted.
4. Economics informs routing decisions but must not override mandatory security or capability requirements.
5. Model switching must be evaluated against actual provider behavior, not assumptions.
6. Fresh-context subtasks must receive written specifications instead of the entire parent conversation.
7. Routing decisions must be observable and explainable.
8. Every claimed cost or performance improvement must come from recorded benchmark evidence.
9. Keep the initial implementation small and testable.
10. Never implement an unverified Pi capability based solely on an assumption.

## 3. Proposed architecture

Diagram (as proposed by the user):

```
Pi extension — observes calls, tool outcomes, compaction and task completion
        |
Call-level signals (failed tests, errors, progress, repeated edits)
Sub-task signals (written spec, acceptance criteria, context size)
        |
Decision engine interface: Rules (no LLM) | Adaptive engine (hosted model initially)
        |
Policy enforcement: security floors -> allowed models -> budgets -> latency -> switching rules
        |
Execution strategy: same-session routing (after spike validation) | fresh-context sub-tasks (separate Pi process)
        |
Observability: JSONL traces · /route · /route off · task receipts
```

### Refinements adopted 2026-12-08 (verified against Pi 1.8.0 source/docs)

- **Execution = Pi virtual model `route/auto`** (`pi.registerVirtualModel`): `route()` runs before every
  request with `reason` user/continuation/retry/direct, `previous`, `messages`. This is call-level routing.
  `/route off` = `pi.setModel(<frontier>)`. Harbor: `--model route/auto --extension ...` (needs adapter subclass).
- **Policy order:** engine -> allowed tiers -> mandatory step-up -> step-down gate -> ceiling/latency ->
  no-switch (priced) -> **floors last**. Implemented in `extension/core/policy.ts`.
- **Signals are a pure function of `request.messages`** (+ compaction flag from `session_compact`).
- **Sub-tasks** via `delegate_subtask` tool -> child `pi --no-extensions --no-session -p` on a written spec.
- Offline e2e uses pi-ai's faux provider registered as `faux` (`npm run e2e`). Faux shares one cache across
  models, so its cache numbers are not realistic.
- Still to verify live (Milestone 2): switch actually changes the next call's model at the provider; cache
  behaviour on switch and on effort change; OpenRouter cache-write billing for OpenAI models.
- **Free pool + shadow pricing (policy 1.1.0, user's budget: free tier only, 50 req/day).** Tiers are NVIDIA
  `:free` models; `policy.shadowPricing` prices each (and models its cache) as Luna/Terra/Sonnet. Calls on the
  same model with a warm cache count the previous prompt as cached. Records carry `usage.shadow`; receipts say
  "SHADOW ESTIMATE, not billed" plus the real billed $0. Real cache behaviour cannot be measured on this pool.

### Layer 1: Pi Agent Runtime

Pi is the existing coding-agent runtime.

Pi owns:
- Agent execution loop.
- Conversation history.
- LLM communication.
- Tool execution.
- Context management.
- Compaction.

Our plugin integrates with Pi through its supported extension APIs.

The plugin must not unnecessarily recreate Pi's conversation manager or agent loop.

Important implementation question:

Can the selected Pi version change the model used for the next LLM call during an active agent run?

This must be experimentally verified.

### Layer 2: Signal Collection

Collect information that helps the routing engine understand task difficulty, risk, and execution progress.

Two categories of signals:

#### A. Task signals

Available before or near the beginning of execution.

Examples:
- Task description.
- Task category.
- Repository information.
- Known sensitive paths.
- Initially identified relevant files.
- Estimated complexity.

#### B. Execution signals

Collected while the agent works.

Examples:
- Tool execution errors.
- Failed tests.
- Repeated edits.
- Number of turns without progress.
- Files actually accessed.
- Files actually modified.
- Command outcomes.

Important distinctions:

- Predicted sensitivity is not the same as observed sensitivity.
- Unknown execution signals must not be falsely represented as zero.
- Sensitive paths discovered later must update the routing context.
- User-provided task wording must never override security policy.

Use deterministic collection wherever possible.

Do not introduce an LLM merely to collect information that can be obtained from runtime events.

### Layer 3: Routing Decision System

Contains two independent routing engines and a separate policy layer.

#### Engine A: Rules Engine

A deterministic implementation.

Possible rules:
- Simple documentation tasks can use an inexpensive model.
- Repeated test failures can trigger escalation.
- Repeated edits can indicate difficulty.
- Successful progress can make step-down eligible.

It should be predictable and easy to test.

#### Engine B: Adaptive Engine

A separate interchangeable implementation.

It may use a lightweight classifier or an LLM-based decision mechanism.

It must:
- Accept the same routing context as the rules engine.
- Return the same output contract.
- Provide a recommendation and explanation.
- Avoid directly executing model switches.

Do not introduce unnecessary machine-learning complexity without enough useful training data.

#### Common recommendation contract

Both engines must return a common structured recommendation containing:

- Recommended model.
- Recommended reasoning effort.
- Confidence.
- Reason for recommendation.

#### Policy enforcement

The policy is independent of the routing engine.

It defines:
- Allowed models.
- Model cost limits.
- Latency targets.
- Minimum model tiers for sensitive paths.
- Minimum reasoning effort.
- Step-up requirements.
- Step-down requirements.
- Switching restrictions.

The policy must be readable and configurable by non-engineers.

The policy is authoritative.

An engine cannot recommend a model below a mandatory security floor.

A user's task description cannot override policy requirements.

### Layer 4: Execution and Economics

This layer has two responsibilities.

#### A. Economics

Before switching, estimate:

- Current model cost.
- Target model cost.
- Prefix token count.
- Cached input tokens.
- Uncached input tokens.
- Output token cost.
- Cache warm/cold state.
- Provider cache lifetime.
- Applicable cache creation or write charges.
- Expected future calls.
- Estimated latency.

Compare staying with the current model against switching to the target model.

Do not assume that caches are shared across different models or providers.

Use actual provider pricing and observed usage data.

Important:
- OpenAI automatic prompt caching does not impose a separate cache-write premium, but cached tokens still have a charge.
- Other providers may have different cache pricing and expiration rules.
- Compaction, model changes, and changes to the prompt prefix may affect cache reuse.

Economics should provide estimates, not silently override mandatory escalation.

#### B. Execution

Support two routing levels.

**Level 1: Between LLM calls**

Choose the model and reasoning effort for the next LLM call in the existing Pi session.

The exact execution mechanism must be verified experimentally.

Do not assume that changing a model between complete agent turns satisfies call-level routing.

**Level 2: Fresh-context subtasks**

Delegate independent work through a separate Pi execution with a written task specification.

The specification should include:
- Objective.
- Relevant files.
- Relevant findings.
- Constraints.
- Expected output.
- Available tools.
- Budget or execution limits.

Do not automatically copy the entire parent conversation into a child process.

Start with one delegation level.

Add limits for:
- Maximum delegation depth.
- Maximum child count.
- Per-task cost budget.
- Execution timeout.

Do not allow uncontrolled recursive delegation.

### Layer 5: Observability and Evaluation

Every routing decision must be recorded in structured JSONL.

Record:
- Task ID.
- Timestamp.
- Engine used.
- Engine inputs.
- Engine recommendation.
- Policy rules applied.
- Final approved decision.
- Stay estimate.
- Switch estimate.
- Cache state.
- Actual provider usage.
- Actual cached and uncached input tokens.
- Output tokens.
- Latency.
- Task outcome.

Provide engineer-facing transparency:

- `/route`: Explain recent routing decisions.
- `/route off`: Disable routing and pin a selected model.
- Task-end receipt: Show model mix, cost, cache hit rate, and estimated cost of staying pinned to the baseline configuration.

The receipt must distinguish measured costs from estimates.

## 4. Architecture flow

The overall flow is:

```
Engineer submits task
    |
    v
Pi Agent Runtime
    |
    v
Signal Collection
    |
    v
Routing Engine
    |
    v
Policy Enforcement
    |
    v
Economics Evaluation
    |
    v
Execution Decision
    |
    +---- Existing-session model routing
    |
    +---- Fresh-context subtask delegation
    |
    v
Pi continues execution
    |
    v
Observability and evaluation
```

This is a logical architecture. Actual Pi extension hooks and execution behavior must be verified before implementation.

## 5. Implementation milestones

Work incrementally. Each milestone must have a clear objective, a test, and an observable result.

Do not jump ahead when an earlier milestone has not been verified.

### Milestone 1 — Establish the runtime

Objective: Get the required Pi environment working locally.

Tasks:
1. Inspect existing development environment.
2. Check Node.js and npm versions.
3. Check Docker availability.
4. Identify and pin the required Pi package version.
5. Install Pi.
6. Configure at least two models.
7. Prefer two different providers with a price ratio of at least 3x.
8. Run a simple coding-agent task.
9. Confirm that Pi can communicate with both models.

Deliverables:
- Runtime version information.
- Installation instructions.
- Working local Pi environment.
- Evidence of successful model calls.

Do not implement the router yet.

### Milestone 2 — Verify Pi execution capabilities

Objective: Establish what the runtime actually supports.

Experiment A: Active-session model switching.

1. Start a Pi session using Model A.
2. Attempt to change to Model B while the agent run is active.
3. Trigger another LLM call.
4. Inspect the actual provider request.
5. Verify which model handled that call.

Experiment B: Turn-boundary switching.

1. Investigate Pi's turn lifecycle.
2. Test whether changing the model between turns affects the next LLM call.
3. Determine whether this works in headless execution.

Experiment C: Reasoning-effort changes.

1. Change reasoning effort during a session.
2. Inspect the next request.
3. Determine whether cache reuse is affected.

Experiment D: Fresh-context child execution.

1. Launch a separate Pi execution.
2. Provide a written specification.
3. Confirm that it receives the intended context.
4. Collect its result.
5. Measure overhead and token usage.

Experiment E: Context integrity.

Inspect what happens to:
- Previous messages.
- Tool calls.
- Thinking blocks.
- Provider-specific content.
- Context compaction.

Deliverables:
- Small experimental scripts.
- Actual request evidence.
- Findings and limitations.
- A documented choice of execution mechanism.

Do not assume third-party extension documentation proves official Pi behavior.

### Milestone 3 — Containerization and Harbor integration

Objective: Make the verified setup reproducible.

Tasks:
1. Create a Dockerfile.
2. Install pinned dependencies.
3. Load the Pi extension inside the container.
4. Keep credentials outside the image.
5. Pin the Harbor version.
6. Configure the Pi adapter.
7. Run a small benchmark task.
8. Verify extension loading in the Harbor trace.

Deliverables:
- Dockerfile.
- Dependency/version information.
- Harbor configuration.
- Successful execution trace.

Do not benchmark the full held-out dataset yet.

### Milestone 4 — Implement signal collection

Objective: Collect routing information reliably.

Tasks:
1. Define a structured routing context.
2. Implement task signal collection.
3. Implement execution signal collection.
4. Track files accessed and modified.
5. Detect tool failures.
6. Capture test outcomes where possible.
7. Track repeated edits.
8. Add progress indicators.
9. Handle unknown and missing signals correctly.

Deliverables:
- Signal collector.
- Routing context schema.
- Unit tests.
- Example collected signal records.

### Milestone 5 — Implement routing engines and policy

Objective: Make routing decisions.

Tasks:
1. Define a common routing engine interface.
2. Implement deterministic rules engine.
3. Implement a second interchangeable engine.
4. Define the recommendation schema.
5. Create the policy configuration.
6. Implement policy enforcement.
7. Add sensitive-path floors.
8. Implement step-up rules.
9. Implement explicit step-down rules.
10. Test that neither engine can bypass policy.

Deliverables:
- Two engines.
- Policy configuration.
- Policy enforcement tests.
- Decision examples.

### Milestone 6 — Implement economics and execution

Objective: Make routing economically aware and executable.

Tasks:
1. Implement prefix-token estimation.
2. Implement provider-specific pricing.
3. Model warm and cold caches.
4. Account for cache lifetime.
5. Estimate stay versus switch cost.
6. Record estimates before execution.
7. Implement the verified session-switching strategy.
8. Implement bounded fresh-context subtask delegation.
9. Track actual provider usage.
10. Compare estimated and actual costs.

Deliverables:
- Economics estimator.
- Execution adapter.
- Subtask delegation.
- Cost estimation tests.
- Actual usage records.

### Milestone 7 — Observability and evaluation

Objective: Prove whether routing works.

Tasks:
1. Implement JSONL decision logging.
2. Implement `/route`.
3. Implement `/route off` and model pinning.
4. Generate task-end receipts.
5. Run the baseline configurations.
6. Run the routed configuration.
7. Evaluate every held-out task.
8. Compare task success, cost, latency, and routing behavior.
9. Document failures and known gaps.
10. Produce the final engineering memo.

Deliverables:
- Decision traces.
- Run files.
- RESULTS.md.
- FAILURES.md.
- CLAIMS.md.
- KNOWN_GAPS.md.
- MEMO.md.

## 6. Benchmark requirements

Use Harbor and SWE-rebench.

Run these configurations against the same held-out tasks:

A. Strongest model pinned, default effort.

B. Cheapest model pinned.

C. Our routing plugin with a named engine and policy.

Report:
- Pass count.
- Cost per passed task.
- Cached input cost.
- Uncached input cost.
- Output cost.
- Cache hit rate.
- Median LLM-call latency.
- Wall-clock time per task.
- Number of switches.

All reported results must come from committed run files and traces.

Do not fabricate missing measurements.

Preserve the held-out task list unchanged.

## 7. Engineering workflow and collaboration rules

Claude should act as a technical collaborator and implementation guide, not an autonomous architect making unlimited changes.

Follow these rules:

1. Explain the problem and intended outcome before implementing a component.
2. Work on one milestone or small task at a time.
3. Inspect the existing repository before creating or modifying files.
4. Prefer minimal implementations.
5. Do not create unnecessary abstractions.
6. Do not add unrelated infrastructure.
7. Do not modify working components without a clear reason.
8. Write tests for important behavior.
9. Run tests after meaningful changes.
10. Explain what changed and why.
11. Distinguish verified behavior from assumptions.
12. Never invent Pi APIs, hooks, provider capabilities, or Harbor behavior.
13. If documentation is unclear, inspect the installed version and run a minimal experiment.
14. Do not silently move to the next milestone.
15. Ask for approval before major architectural changes.

When a task is too large, break it into smaller implementation steps.

### Expected response format for each implementation task

Before coding, provide:

**Problem:** What are we solving?

**Why:** Why is this necessary?

**Approach:** What is the smallest implementation?

**Files:** Which files need to be created or modified?

**Verification:** How will we prove it works?

After implementation, report:

**Implemented:** What changed?

**Tested:** What tests or experiments ran?

**Evidence:** What did the results demonstrate?

**Limitations:** What remains unverified?

**Next step:** What is the smallest logical next task?

## 8. Scope protection

Do not prematurely add:

- Docker orchestration platforms.
- Kubernetes.
- MCP or A2A.
- Multiple agent frameworks.
- Complex distributed scheduling.
- Unnecessary databases.
- Unnecessary dashboards.
- Deep recursive delegation.
- Machine-learning training pipelines without useful training data.

Prefer the smallest implementation that satisfies the assignment.

## 9. Definition of success

The project is successful when:

1. Pi can execute tasks through our plugin.
2. Model routing works at the required routing boundaries.
3. Two interchangeable engines work.
4. Policy enforcement cannot be bypassed by engine recommendations or user task wording.
5. Switching costs are estimated and compared with actual provider usage.
6. Fresh-context subtasks work with bounded execution.
7. Context integrity is preserved.
8. Routing decisions are transparent.
9. Harbor can execute the plugin.
10. Benchmark results are reproducible and honestly reported.
11. The engineer can explain the system's architecture and its limitations.

**Final principle: Build a small system whose behavior we can prove, rather than a sophisticated system whose behavior we merely assume.**
