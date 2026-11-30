# Product Requirements Document & Technical Specification: **FlowPilot**
**Markdown-First UI End-to-End Testing with Composable Skills & Deterministic Lockfiles**

* **Document Version:** 2.0 (Complete Standalone Specification)
* **Status:** Ready for Engineering Implementation
* **Target Audience:** Full-Stack / Tooling Engineers, QA Infrastructure Engineers, Developer Experience (DX) Teams
* **Distribution:** Open-Source CLI, MCP Server & Local Web Studio (`npm` package: `flowpilot`)

---

## 1. Executive Summary & Product Philosophy

### 1.1 Problem Statement
Engineering teams building web and mobile applications currently face a frustrating choice in UI end-to-end (E2E) testing:
1. **Declarative YAML runners (e.g., Maestro)** offer clean readability and zero app instrumentation, but rely on rigid step-by-step selectors and brittle expression workarounds (`${vars.foo}`). Minor UI layout changes, conditional modals, or multi-step drawers break tests, while complex flows turn YAML into an awkward pseudo-programming language.
2. **Code-first agentic runners (e.g., `e2e-inc/e2e`, Stagehand)** handle dynamic UIs via LLM exploration and replay caching, but still force developers to write, review, and maintain imperative TypeScript files, SDK imports, locator abstractions, and `async`/`await` boilerplate.

### 1.2 Product Vision
**FlowPilot** combines **natural Markdown authoring (`FLOW.md`) and folder-based composable skills (`SKILL.md`)** with **verification-gated LLM exploration and deterministic lockfile replay (`.lock.json`)**:
* **Authoring feels like writing documentation or AI Agent Skills:** Tests (`*.flow.md`), reusable sub-flows (`*.skill.md`), and shared suite context (`CONTEXT.md`) are written in plain, human-readable Markdown with tiny YAML frontmatter—zero CSS/XPath selectors and zero `${vars.foo}` template syntax.
* **CI execution runs like deterministic compiled code:** During local authoring (`heal` or `record` mode), FlowPilot compiles prose intent, binds dynamic generators and secrets, explores the live UI, verifies outcomes, and writes a human-reviewable lockfile (`.flowpilot/lock/*.lock.json`). In CI (`strict` mode), FlowPilot replays the lockfile directly against the browser or mobile simulator with **zero navigation LLM calls**, sub-second assertions, and immediate drift/staleness detection.

### 1.3 "Don't Reinvent the Wheel" Reuse Architecture
FlowPilot is intentionally designed so a mid-level TypeScript engineer can build and maintain it without reinventing browsers, mobile accessibility drivers, trace viewers, or LLM SDKs. Nearly 90% of the heavy lifting reuses battle-tested, permissively licensed open-source packages:

| Subsystem | Open-Source Package Reused | Why Reuse Instead of Reinventing |
| :--- | :--- | :--- |
| **Web Automation & Traces** | **`playwright-core`** (Apache-2.0) | Industry-standard Chromium/Firefox/WebKit automation, ARIA accessibility snapshots (`locator.ariaSnapshot()`), auto-waiting, file uploads, and **Playwright Trace Viewer** (`trace.zip`) for time-travel debugging. |
| **Mobile Automation (iOS/Android)** | **`agent-device`** by Callstack (MIT) | Normalizes iOS Simulator (XCTest/AX) and Android Emulator (ADB/UIAutomator) accessibility trees into compact semantic node snapshots and dispatches taps, swipes, and text without custom native code. |
| **Markdown & Frontmatter AST** | **`gray-matter`** + **`unified`** + **`remark-parse`** (MIT) | Standard CommonMark AST and YAML frontmatter parsing with exact line/column source positions for fast linting and granular section hashing. |
| **Schema Validation** | **`zod`** + **`zod-to-json-schema`** (MIT) | Runtime validation for configs, frontmatter, lockfiles, and LLM structured outputs. |
| **LLM Routing & Structured Outputs** | **Vercel AI SDK (`ai`)** (Apache-2.0) | Unified `generateObject` interface across Anthropic, OpenAI, Google Gemini, and Ollama with strict Zod output enforcement. |
| **AI Coding Agent Integration** | **`@modelcontextprotocol/sdk`** (MIT) + **`@agentclientprotocol/sdk`** (Apache-2.0) | Native **MCP Server** so Claude Code, Cursor, Codex CLI, Windsurf, and Cline can author/run/heal flows, plus **ACP** client support to delegate LLM calls to an already-authenticated local coding agent without separate API keys. |
| **CLI & Terminal UX** | **`citty`** + **`@clack/prompts`** (MIT) | Clean subcommands, interactive local prompts, streaming step progress, and CI-safe non-interactive logs. |

---

## 2. Personas & User Stories

### 2.1 Personas
1. **Product Engineer (Priya):** Wants to write a readable 25-line E2E test for a new feature in 3 minutes without hunting for DOM selectors or learning custom DSL expressions.
2. **QA / Release Lead (Marcus):** Demands fast, deterministic CI gates with zero surprise token bills, zero silent false positives, and git-reviewable lockfiles.
3. **AI Coding Agent (Claude Code / Cursor / Codex):** Operates inside the developer's terminal or IDE via MCP to inspect screens, compose existing login/setup skills, generate new `.flow.md` specs, and heal stale lockfiles after intentional UI changes.

### 2.2 User Stories

| ID | Persona | User Story | Priority |
| :--- | :--- | :--- | :--- |
| **US-1** | Product Engineer | As an engineer, I want to write E2E flows in natural Markdown (`*.flow.md`) without `${...}` template syntax or CSS selectors so tests read like clear product specs. | P0 |
| **US-2** | Product Engineer | As an engineer, I want to define reusable workflows like login or tax-document upload as `*.skill.md` files in folders and invoke them in plain English across any flow. | P0 |
| **US-3** | Product Engineer | As an engineer, I want explored UI actions and compiled assertions saved to `.flowpilot/lock/` **only after** downstream postconditions and expected outcomes pass, so broken hallucinations are never locked. | P0 |
| **US-4** | QA Lead | As a QA lead, I want CI runs (`--mode strict`) to execute 100% deterministically from `.lock.json` with **zero navigation LLM calls**, failing immediately if either the Markdown changed (`LOCK_DRIFT_DETECTED`) or the app UI diverged (`CACHE_STALE`). | P0 |
| **US-5** | Product Engineer | As an engineer running locally (`--mode heal`), when a UI label or step changes mid-flow, I want FlowPilot to replay the valid locked prefix, hand off to the LLM at the exact point of divergence, and update the lockfile once outcomes pass. | P0 |
| **US-6** | Product Engineer | As an engineer, I want secrets declared in frontmatter (`secrets: [STRIPE_TEST_CARD]`) redacted from FlowPilot-controlled text, prompts, logs, and lockfiles. Full traces and screenshots can contain credentials. | P0 |
| **US-7** | AI Coding Agent | As an AI coding agent connected via MCP, I want structured tools to browse existing skills, inspect live ARIA trees, validate Markdown specs, run flows, and review lockfile diffs. | P0 |
| **US-8** | Product Engineer | As an engineer with a local Claude Code or Codex subscription, I want FlowPilot (`provider: acp`) to delegate local compilation and healing through ACP without requiring separate LLM API keys. | P1 |
| **US-9** | Mobile Engineer | As a mobile engineer, I want to execute the exact same `*.flow.md` and `*.skill.md` specs against iOS Simulators and Android Emulators via `agent-device`. | P1 |
| **US-10** | Product Engineer | As an engineer debugging a failure, I want a local Web Studio (`flowpilot studio`) pairing `FLOW.md` step status and lockfile diffs with an embedded Playwright Trace Viewer. | P1 |

---

## 3. System Architecture Overview

```text
+-----------------------------------------------------------------------------+
|                     Filesystem Test Suite (`flows/`)                        |
|   CONTEXT.md (Inherited Rules)  |  *.skill.md (Composable Sub-Flows)        |
|   *.flow.md (Executable Tests)  |  ./assets/* (Co-located Upload Fixtures)  |
+---------------------------------+-------------------------------------------+
                                  | gray-matter + unified/remark-parse
                                  v
+-----------------------------------------------------------------------------+
|                       Markdown Compiler & Linker                            |
|   1. Context Chain Merger (Root -> Subfolder CONTEXT.md)                    |
|   2. Skill Catalog Indexer (*.skill.md frontmatter + cycle check)           |
|   3. Granular SHA-256 Hasher (Context, Per-Step, Skill, Expected Outcome)   |
|   4. Intent Binder (1 structured LLM call on miss -> ValueSources & Slots)  |
+---------------------------------+-------------------------------------------+
                                  |
                +-----------------+-----------------+
                | (--mode strict / Lock Hit)        | (--mode heal|record / Miss)
                v                                   v
+-------------------------------+   +-----------------------------------------+
|  Deterministic Lock Executor  |   |   Live Explorer & Outcome Compiler      |
| - Replays StableLocators      |   | - Bounded ARIA/AX loop + on-demand PNG  |
| - Pure-TS ValueGenerators     |   | - SecretVault masking/unmasking         |
| - Zero-LLM DOM/AX Assertions  |   | - Compiles Outcomes -> DOM Assertions   |
| - Multimodal Judge ONLY on    |   | - Commits .lock.json ONLY after         |
|   "**Visual Check:**" steps   |   |   Skill & Flow Verification Gates pass  |
+---------------+---------------+   +--------------------+--------------------+
                |                                        |
                +-------------------+--------------------+
                                    | UIEngineDriver Interface
                    +---------------+---------------+
                    v                               v
      +---------------------------+   +---------------------------+
      | WebDriverAdapter          |   | MobileDriverAdapter       |
      | (playwright-core)         |   | (Callstack agent-device)  |
      | Chromium / Firefox / WK   |   | iOS Sim / Android Emul    |
      +---------------------------+   +---------------------------+
```

---

## 4. Filesystem Convention & Authoring Specification

### 4.1 Project Configuration (`flowpilot.config.yaml`)
Placed at the repository root and validated via Zod on startup.

```yaml
version: "2"
flowsDir: "./flows"
lockDir: "./.flowpilot/lock"
artifactsDir: "./.flowpilot/artifacts"

target:
  platform: web                      # "web" | "ios" | "android"
  baseUrl: "http://localhost:3000"
  browser: chromium                  # "chromium" | "firefox" | "webkit"
  viewport: { width: 1280, height: 800 }
  headless: true
  # Mobile settings (used when platform is "ios" or "android"):
  deviceName: "iPhone 16"
  appId: "com.acme.shop"

ai:
  provider: anthropic                # "anthropic" | "openai" | "google" | "ollama" | "acp"
  compilerModel: "claude-sonnet-4-20250514"
  explorerModel: "claude-sonnet-4-20250514"
  judgeModel: "claude-sonnet-4-20250514"
  acpCommand: "claude"               # Invoked over stdio when provider == "acp"
  maxStepsPerExplore: 8
  maxModelCallsPerFlow: 30
  temperature: 0

execution:
  mode: heal                         # Default local: "heal" | Default CI (CI=true): "strict" | "record" | "off"
  defaultTimeoutMs: 5000
```

### 4.2 Suite Folder Hierarchy
FlowPilot discovers context rules, reusable skills, executable flows, and uploadable test assets purely by directory convention—requiring zero `import` paths or central registries:

```text
flows/
├── CONTEXT.md                           # Global guardrails, shared personas, staging defaults
├── assets/
│   └── avatar-default.png               # Suite-wide fallback asset
├── skills/
│   ├── auth/
│   │   ├── login-customer.skill.md      # Auto-indexed across entire suite
│   │   └── login-admin.skill.md
│   └── billing/
│       ├── apply-tax-exemption.skill.md
│       └── assets/
│           └── irs-501c3.pdf            # Skill-scoped asset
└── checkout/
    ├── CONTEXT.md                       # Folder-scoped context (merged over root CONTEXT.md)
    ├── guest-promo-checkout.flow.md     # Executable E2E test
    ├── b2b-tax-exempt-order.flow.md     # Naturally composes auth + billing skills
    └── assets/
        └── purchase-order.pdf           # Flow-scoped asset
```

### 4.3 The Three Markdown File Specifications

#### A. `CONTEXT.md` (Hierarchical Suite & Folder Context)
FlowPilot walks from `flowsDir` down to a target flow's directory and merges all `CONTEXT.md` files in root-to-leaf order.

````markdown
---
secrets: [CUSTOMER_PASSWORD, STRIPE_TEST_CARD]
---

## Global Guardrails
- Never click "Delete Account" or submit live production wire transfers.
- If a cookie consent banner ("Accept All") blocks interaction, dismiss it.

## Shared Test Data
- Standard customer login is `alex@acme-staging.test` with password `CUSTOMER_PASSWORD`.
- Standard test credit card number is `STRIPE_TEST_CARD` with expiry `12/30` and CVC `424`.
````

#### B. `*.skill.md` (Folder-Based Composable Skill)
Modeled directly after AI Agent `SKILL.md` conventions. Encapsulates a reusable, parameterizable UI workflow with its own mandatory **Postconditions** verification gate.

````markdown
---
name: apply-tax-exemption
description: Opens the tax exemption form on checkout or billing, enters an organization name, uploads an exemption PDF, and verifies $0 tax status.
inputs:
  - name: organization_name
    description: Legal entity name to type into the exemption form
    required: false
    default: "Acme Non-Profit Foundation"
  - name: certificate_file
    description: Filename of the exemption PDF to upload
    required: false
    default: "irs-501c3.pdf"
secrets: []
---

## Guardrails
- Do not submit the final order while inside this skill.

## Steps
1. Open the tax exemption section or modal on the current page.
2. Enter `organization_name` into the legal entity field.
3. Upload `certificate_file` in the certificate file input.
4. Click submit on the tax exemption form.

## Postconditions
- `"Tax Exempt Applied"` or `"$0.00"` tax line item is visible on screen.
````

#### C. `*.flow.md` (Executable Test Flow)
Describes an end-to-end user journey in plain English, invoking skills naturally inside `## Steps` and declaring verifiable end states in `## Expected Outcome`.

````markdown
---
name: B2B Tax-Exempt Checkout with Promo Code
tags: [checkout, b2b, smoke]
target: web
secrets: []
timeout_sec: 90
---

## Context & Test Data
- Use promo code `B2B15`.
- Generate a fresh unique contact email for each run.

## Steps
1. Log in as a standard customer.
2. Open `/products/standing-desk`, choose the `Walnut` finish, set quantity to `2`, and add to cart.
3. Open the cart drawer, apply promo code `B2B15`, and proceed to checkout.
4. Apply tax exemption for organization `"Global Relief Org"` using `irs-501c3.pdf`.
5. **Visual Check:** Confirm the order summary displays both the 15% `B2B15` discount and `$0.00` estimated tax with no overlapping labels.
6. Enter the unique contact email and standard test credit card details, then continue to the order review step.

## Expected Outcome
- Current URL contains `/checkout/review`.
- `"Place Order"` button is visible and enabled.
````

### 4.4 Formal Markdown AST Rules & Conventions
`flowpilot validate` parses Markdown files with `gray-matter` and `remark-parse` in under $50\text{ ms}$ and enforces these exact structural rules:

1. **Required H2 Sections:**
   * `*.skill.md`: Must contain `## Steps` (ordered Markdown list `1.`, `2.`) and `## Postconditions` (unordered Markdown list `-`). Optional: `## Guardrails`.
   * `*.flow.md`: Must contain `## Steps` (ordered Markdown list `1.`, `2.`) and `## Expected Outcome` (unordered Markdown list `-`). Optional: `## Context & Test Data`, `## Setup`, `## Teardown`. Setup and teardown are executable sections. Teardown runs after an attempt, including a failed setup or step; report teardown failures without changing the flow result.
2. **Four Zero-Syntax Conventions:**
   * **Inline Code Backticks (`` `...` ``):** Preserved as exact literal tokens in the AST for URLs (`` `/products/standing-desk` ``), exact UI text, promo codes (`` `B2B15` ``), skill input names, filenames (`` `irs-501c3.pdf` ``), and secret env keys (`` `STRIPE_TEST_CARD` ``).
   * **Bold `**Visual Check:**` Prefix:** Any step or outcome bullet starting with `**Visual Check:**` (case-insensitive) is compiled as `kind: "visual_check"`, invoking the Context-Isolated Multimodal Judge at runtime even during cached runs.
   * **Secret Frontmatter Declaration:** Every environment variable used as a secret in `CONTEXT.md`, `*.skill.md`, or `*.flow.md` must be listed in `secrets: [...]` frontmatter (`^[A-Z0-9_]+$`). Missing environment variables fail immediately at startup with `CONFIG_SECRET_MISSING`.
   * **Deterministic Asset Path Cascade:** Any uploaded filename resolves deterministically in order:
     1. `<current-flow-dir>/assets/<filename>`
     2. `<active-skill-dir>/assets/<filename>` (when executing inside a skill)
     3. `<flowsDir>/assets/<filename>`
     Missing files fail validation immediately with `ASSET_NOT_FOUND`.

---

## 5. Data Models, Schemas & Internal Interfaces (TypeScript)

### 5.1 Frontmatter Schemas (`src/compiler/schemas.ts`)

```typescript
import { z } from "zod";

export const SecretKeySchema = z.string().regex(/^[A-Z][A-Z0-9_]*$/);

export const ContextFrontmatterSchema = z.object({
  secrets: z.array(SecretKeySchema).default([]),
});

export const SkillInputDefSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/),
  description: z.string().min(3),
  required: z.boolean().default(false),
  default: z.string().optional(),
});

export const SkillFrontmatterSchema = z.object({
  name: z.string().regex(/^[a-z0-9-]+$/),
  description: z.string().min(10).max(300),
  inputs: z.array(SkillInputDefSchema).default([]),
  secrets: z.array(SecretKeySchema).default([]),
});

export const FlowFrontmatterSchema = z.object({
  name: z.string().min(3),
  tags: z.array(z.string()).default([]),
  target: z.enum(["web", "ios", "android"]).optional(),
  secrets: z.array(SecretKeySchema).default([]),
  timeout_sec: z.number().int().positive().default(120),
});
```

### 5.2 Value Sources, Compilation Plan & Assertions (`src/compiler/types.ts`)

```typescript
export type GeneratorFn =
  | "unique_email"
  | "unique_uuid"
  | "unique_string"
  | "unique_phone"
  | "today_yyyy_mm_dd"
  | "timestamp_iso";

export type ValueSource =
  | { type: "literal"; value: string }
  | { type: "generator"; fn: GeneratorFn; prefix?: string }
  | { type: "secret"; envKey: string }
  | { type: "skill_input"; inputName: string }
  | { type: "asset_path"; filename: string };

export interface StableLocator {
  role: string;                  // Normalized ARIA/AX role: "button", "textbox", "radio", "link"
  name: string;                  // Accessible name / label
  testId?: string;               // data-testid / accessibilityIdentifier / resource-id
  parentContext?: string;        // Nearest heading, dialog, or landmark label
  nth?: number;                  // 0-based index when identical siblings share parentContext
}

export type LockedAction =
  | { kind: "open"; url: string }
  | { kind: "click"; locator: StableLocator }
  | { kind: "fill"; locator: StableLocator; valueSource: ValueSource }
  | { kind: "select"; locator: StableLocator; valueSource: ValueSource }
  | { kind: "upload_file"; locator: StableLocator; valueSource: ValueSource }
  | { kind: "press"; key: string }
  | { kind: "scroll"; direction: "up" | "down"; amount: number };

export type DeterministicAssertion =
  | { kind: "url_contains"; value: string }
  | { kind: "url_matches"; regex: string }
  | { kind: "visible_text"; value: string; exact?: boolean }
  | { kind: "not_visible_text"; value: string }
  | {
      kind: "locator_state";
      locator: StableLocator;
      state: "visible" | "hidden" | "enabled" | "disabled" | "checked" | "visible_and_enabled";
    }
  | { kind: "locator_text_contains"; locator: StableLocator; expectedSubstring: string }
  | { kind: "any_of"; assertions: DeterministicAssertion[] }
  | { kind: "visual_judge_fallback"; claim: string };
```

### 5.3 Unified Driver Interface (`src/drivers/types.ts`)
Implemented identically by `WebDriverAdapter` (`playwright-core`) and `MobileDriverAdapter` (`agent-device`):

```typescript
export interface SemanticNode {
  ref: string;                   // Ephemeral snapshot ID per observation, e.g. "e12"
  role: string;
  name: string;
  testId?: string;
  value?: string;
  disabled?: boolean;
  checked?: boolean;
  inViewport: boolean;
  parentContext?: string;
}

export interface ScreenObservation {
  timestamp: string;
  platform: "web" | "ios" | "android";
  routeOrScreenId: string;       // URL pathname+search (web) or foreground Activity/ViewController (mobile)
  title?: string;
  treeText: string;              // Indented ARIA/AX tree (< 4,000 tokens, secrets masked)
  nodes: Map<string, SemanticNode>;
  treeHash: string;              // SHA-256 of normalized role+name+state hierarchy
}

export interface UIEngineDriver {
  startSession(): Promise<void>;
  stopSession(): Promise<void>;
  open(urlOrDeepLink: string): Promise<void>;
  observe(): Promise<ScreenObservation>;
  captureScreenshot(): Promise<Buffer>; // PNG downscaled to max 1280px long-edge
  executeByRef(
    ref: string,
    action: { kind: "click" | "fill" | "select" | "upload_file" | "press" | "scroll"; rawValue?: string; direction?: "up" | "down"; amount?: number },
    isSecret?: boolean
  ): Promise<StableLocator>;
  executeLockedAction(action: LockedAction, resolvedPlaintextValue?: string, isSecret?: boolean): Promise<void>;
  evaluateAssertion(assertion: Exclude<DeterministicAssertion, { kind: "visual_judge_fallback" }>, timeoutMs?: number): Promise<boolean>;
  waitForSettled(timeoutMs?: number): Promise<void>;
}
```

### 5.4 Lockfile Schemas (`*.flow.lock.json` & `*.skill.lock.json`)
Committed to git under `.flowpilot/lock/` mirroring the `flows/` directory tree.

#### Repository contract
- Commit `flowpilot.config.yaml`, flows, skills, contexts, non-sensitive fixtures, and the corresponding per-source lockfiles. Commit lock changes with their Markdown changes. Never commit credentials or `.env` files.
- Store source paths relative to the workspace root. Use deterministic JSON formatting and omit timestamps, machine paths, and generated transaction IDs from committed locks.
- Store traces, screenshots, reports, caches, writer coordination, and recovery journals outside version control. Full traces are retained by default and can contain credentials and other sensitive data. Users control access and retention.
- Validate lock schema version, source and context hashes, and referenced skill locks before strict execution. Missing or stale dependencies fail before browser startup. Platform and browser variants must have explicit identities before support for multiple variants is shipped; one variant must never overwrite another.
- A failed verification changes no lockfiles. After verification, stage all updates and create an ignored recovery journal before replacing any committed file. A writer lock excludes other FlowPilot writers and causes readers to fail closed during publication. If publication is interrupted, `flowpilot lock recover` checks the journal and completes the verified update. It must refuse to overwrite files modified outside the interrupted transaction. Git and other external readers can observe an intermediate state; the filesystem does not offer atomic multi-file replacement.
- `flowpilot init` creates safe ignore rules without overwriting user entries. Lock status reports missing and stale flow locks. Orphan reporting, variant support, and semantic lock diffs are acceptance requirements for the complete product, not claims about the first implementation.

The examples below illustrate the target v2 schema. The early implementation writes version 1 locks with the same per-source layout; it does not yet implement all v2 fields or lock variants.

#### Flow Lockfile Example (`.flowpilot/lock/checkout/b2b-tax-exempt-order.flow.lock.json`)
```json
{
  "lockfileVersion": "2.0",
  "sourceFile": "flows/checkout/b2b-tax-exempt-order.flow.md",
  "platform": "web",
  "hashes": {
    "contextChainHash": "e3b0c442",
    "flowContextSectionHash": "7a91f210",
    "expectedOutcomeHash": "4d22b891"
  },
  "slots": {
    "promo_code": { "type": "literal", "value": "B2B15" },
    "contact_email": { "type": "generator", "fn": "unique_email" },
    "test_card": { "type": "secret", "envKey": "STRIPE_TEST_CARD" }
  },
  "steps": [
    {
      "stepNumber": 1,
      "stepMarkdown": "Log in as a standard customer.",
      "stepHash": "81c4a902",
      "execution": {
        "kind": "skill_call",
        "skillName": "login-customer",
        "skillLockFile": "skills/auth/login-customer.skill.lock.json",
        "boundInputs": {}
      }
    },
    {
      "stepNumber": 2,
      "stepMarkdown": "Open `/products/standing-desk`, choose the `Walnut` finish, set quantity to `2`, and add to cart.",
      "stepHash": "19f02d3e",
      "execution": {
        "kind": "action_sequence",
        "precondition": { "routePattern": "*" },
        "actions": [
          { "kind": "open", "url": "/products/standing-desk" },
          { "kind": "click", "locator": { "role": "radio", "name": "Walnut", "parentContext": "Finish" } },
          {
            "kind": "fill",
            "locator": { "role": "spinbutton", "name": "Quantity" },
            "valueSource": { "type": "literal", "value": "2" }
          },
          { "kind": "click", "locator": { "role": "button", "name": "Add to Cart" } }
        ],
        "postcondition": { "routePattern": "/products/standing-desk" }
      }
    },
    {
      "stepNumber": 4,
      "stepMarkdown": "Apply tax exemption for organization \"Global Relief Org\" using `irs-501c3.pdf`.",
      "stepHash": "c309ab12",
      "execution": {
        "kind": "skill_call",
        "skillName": "apply-tax-exemption",
        "skillLockFile": "skills/billing/apply-tax-exemption.skill.lock.json",
        "boundInputs": {
          "organization_name": { "type": "literal", "value": "Global Relief Org" },
          "certificate_file": { "type": "asset_path", "filename": "irs-501c3.pdf" }
        }
      }
    },
    {
      "stepNumber": 5,
      "stepMarkdown": "**Visual Check:** Confirm the order summary displays both the 15% `B2B15` discount and `$0.00` estimated tax with no overlapping labels.",
      "stepHash": "55e811a0",
      "execution": {
        "kind": "visual_check",
        "claim": "The order summary displays both the 15% B2B15 discount and $0.00 estimated tax with no overlapping labels."
      }
    }
  ],
  "compiledOutcomes": [
    {
      "bulletMarkdown": "Current URL contains `/checkout/review`.",
      "assertion": { "kind": "url_contains", "value": "/checkout/review" }
    },
    {
      "bulletMarkdown": "\"Place Order\" button is visible and enabled.",
      "assertion": {
        "kind": "locator_state",
        "locator": { "role": "button", "name": "Place Order" },
        "state": "visible_and_enabled"
      }
    }
  ]
}
```

#### Skill Lockfile Example (`.flowpilot/lock/skills/billing/apply-tax-exemption.skill.lock.json`)
```json
{
  "lockfileVersion": "2.0",
  "skillName": "apply-tax-exemption",
  "sourceFile": "flows/skills/billing/apply-tax-exemption.skill.md",
  "skillHash": "9021fa44",
  "actions": [
    { "kind": "click", "locator": { "role": "button", "name": "Add Tax Exemption" } },
    {
      "kind": "fill",
      "locator": { "role": "textbox", "name": "Legal Entity Name" },
      "valueSource": { "type": "skill_input", "inputName": "organization_name" }
    },
    {
      "kind": "upload_file",
      "locator": { "role": "button", "name": "Upload Certificate" },
      "valueSource": { "type": "skill_input", "inputName": "certificate_file" }
    },
    { "kind": "click", "locator": { "role": "button", "name": "Submit Exemption" } }
  ],
  "compiledPostconditions": [
    {
      "kind": "any_of",
      "assertions": [
        { "kind": "visible_text", "value": "Tax Exempt Applied" },
        { "kind": "visible_text", "value": "$0.00" }
      ]
    }
  ]
}
```

---

## 6. Compilation, Execution & Self-Healing State Machines

### 6.1 Granular Hashing & Drift Detection Formulas
To prevent silent semantic drift when someone edits Markdown prose, `src/compiler/hasher.ts` computes 8-character hex prefixes of SHA-256 digests over normalized AST text:

$$\text{Hash}(x) = \text{SHA256}(\text{trim}(\text{normalizeWhitespace}(x)))[0..8]$$

* `contextChainHash`: Hash of merged `CONTEXT.md` files from `flowsDir` to flow directory.
* `flowContextSectionHash`: Hash of `## Context & Test Data` in `*.flow.md`.
* `stepHash`: Hash of individual numbered step $k$ in `## Steps`.
* `skillHash`: Hash of frontmatter inputs + `## Steps` + `## Postconditions` in `*.skill.md`.
* `expectedOutcomeHash`: Hash of all bullets in `## Expected Outcome`.

#### Surgical Hash Invalidation Matrix

| Change Detected | Behavior in `--mode strict` (CI) | Behavior in `--mode heal` (Local Dev) |
| :--- | :--- | :--- |
| **No hashes changed & UI matches** | Replays 100% deterministically (0 navigation LLM calls). | Replays 100% deterministically (0 navigation LLM calls). |
| **Edited data in `## Context & Test Data`** (e.g., `B2B15` to `B2B25`) | Fails immediately with `LOCK_DRIFT_DETECTED` (exit code `3`). | Re-runs `IntentBinder` (1 LLM call) to update `slots`, then replays existing step locators without re-exploring the UI. |
| **Edited Step $k$ in `## Steps`** | Fails immediately with `LOCK_DRIFT_DETECTED` at Step $k$. | Replays Steps $1 \dots (k-1)$ from lockfile, explores Step $k$ live, and resumes lock replay for Steps $(k+1) \dots N$ if preconditions match. |
| **Edited `## Expected Outcome`** | Fails immediately with `LOCK_DRIFT_DETECTED`. | Replays Steps $1 \dots N$ from lockfile, then runs `OutcomeCompiler` on final screen to compile and verify the updated bullets. |
| **App UI changed inside Flow Step $k$** | Fails at broken action $i$ with `CACHE_STALE` (exit code `3`). | Replays valid action prefix $0 \dots (i-1)$, hands off to Explorer LLM at action $i$, verifies outcomes, and updates `.flow.lock.json`. |
| **App UI changed inside Shared Skill** | Fails with `SKILL_CACHE_STALE` (exit code `3`). | Heals `*.skill.lock.json` **once** when the skill's `## Postconditions` pass; all other flows calling that skill immediately inherit the healed lockfile. |

### 6.2 `SecretVault` Redaction & Runtime Value Resolution
1. At startup, `SecretVault` loads every key in `secrets` frontmatter from `process.env`. Missing variables abort with exit code `2` (`CONFIG_SECRET_MISSING`).
2. Each secret is assigned a symbolic token `{{slot:SECRET_<KEY>}}`.
3. **Outbound Scrubbing:** Before FlowPilot-controlled text (`CONTEXT.md`, `obs.treeText`, error messages) is sent to an LLM or written to logs or lockfiles, `SecretVault.redact(str)` replaces any accidental plaintext occurrence of a registered secret value with `[REDACTED:<KEY>]`.
4. **Driver-Boundary Unmasking:** When the Explorer LLM or Lock Executor fills an input with `{ type: "secret", envKey: "STRIPE_TEST_CARD" }`, `ValueResolver` passes the plaintext string exclusively to `driver.executeByRef(..., isSecret = true)` / `driver.executeLockedAction(..., isSecret = true)`, while noting that full Playwright traces can contain secrets.
5. **Pure-TS Generator Resolution:** On every run (including zero-LLM `strict` CI runs), `{ type: "generator", fn: "unique_email" }` executes purely in TypeScript (`fp-${Date.now().toString(36)}-${randomHex(4)}@example.test`), ensuring fresh collision-free data per test run.

### 6.3 Pre-Flight Compilation (`IntentBinder`)
Triggered only in `heal`, `record`, or `off` mode when a lockfile is missing or `contextChainHash` / `flowContextSectionHash` / `stepHash` changed.
* **Inputs:** Merged `CONTEXT.md` (redacted), parsed `FLOW.md` AST, Skill Catalog summaries (`name`, `description`, `inputs[]`), and list of built-in `GeneratorFn` names.
* **Output:** Validated via Vercel AI SDK `generateObject()` into `CompilationPlan`:
  * Maps prose test data (e.g., *"fresh unique contact email"*, *"promo code `B2B15`"*) into named `slots: Record<string, ValueSource>`.
  * Maps steps matching a skill's domain (e.g., *"Log in as a standard customer"*, *"Apply tax exemption..."*) into `skill_call` entries with typed `boundInputs`.
  * Enforces Skill Call Stack rules: maximum nesting depth $D_{\max} = 3$, rejecting any cycle $S_a \to \dots \to S_a$ with `SKILL_CIRCULAR_DEPENDENCY`.

### 6.4 Live Exploration & Prefix-Handoff Loop (`Explorer`)
When executing an uncached step or healing a broken locked step at action index $i$:
1. Set `stepBudget = config.ai.maxStepsPerExplore` (default $8$).
2. Loop while `actionsTaken < stepBudget`:
   * `await driver.waitForSettled()` and capture `obs = await driver.observe()`.
   * Build Explorer prompt containing:
     * Step goal + merged `guardrails` (`avoid` rules).
     * Available semantic `slots` formatted as `{{slot:<name>}}` tokens (so the LLM emits `{{slot:contact_email}}` rather than inventing literal data, allowing FlowPilot to persist `{ type: "generator", fn: "unique_email" }` in the lockfile!).
     * If healing from index $i > 0$: summary of already-executed prefix actions $0 \dots (i-1)$ with instruction: *"Actions above already ran on the live session. Continue from the current screen; inspect state before clicking submit buttons to avoid duplicate side effects."*
     * Current `obs.routeOrScreenId` and `obs.treeText` (viewport elements prioritized; offscreen elements summarized).
     * Screenshot PNG attached **only** if the previous turn returned `decision: "request_screenshot"`.
   * Call `generateObject()` with `ExplorerDecisionSchema`:
     * `act`: `{ ref, kind, rawValueOrSlotToken, reasoning }`
     * `request_screenshot`: `{ reason }`
     * `step_complete`: `{ summary }`
     * `blocked`: `{ reason }`
   * **Loop & Guardrail Checks:** Reject `act` if target node matches a guardrail prohibition or if the exact same `(ref, kind, rawValue)` was attempted on the identical `obs.treeHash` (prevents dead-button infinite loops).
   * Execute via `driver.executeByRef()`, capture the returned `StableLocator`, map any `{{slot:...}}` token back to its underlying `ValueSource`, and append the `LockedAction` to `provisionalStepBuffer`.

### 6.5 Outcome Assertion Compilation & Double-Verification Gate
1. **Skill Verification Gate:** When a skill finishes its steps during exploration, `OutcomeCompiler` translates `## Postconditions` bullets into `DeterministicAssertion` objects and immediately runs `driver.evaluateAssertion()` on the live screen. Only if `evaluateAssertion()` returns `true` is `provisionalSkillLock` queued for commit.
2. **Flow Verification Gate (`## Expected Outcome`):** After all flow steps finish, `OutcomeCompiler` translates each `## Expected Outcome` bullet into a `DeterministicAssertion` and immediately tests it against `driver.evaluateAssertion()` on the live screen:
   * **Passes live deterministic check:** Saved into `compiledOutcomes` in `.flow.lock.json`, and all provisional skill/flow locks are published using the recoverable transaction described in section 5.4.
   * **Requires visual semantics:** Saved as `visual_judge_fallback` (logged clearly in CLI output) and evaluated by the Context-Isolated Judge, including in strict mode.
   * **Fails check:** Run fails with `EXPECTED_OUTCOME_FAILED` (exit code `1`), and **all provisional lock updates are discarded**—guaranteeing broken runs never poison `.flowpilot/lock/`.

### 6.6 Context-Isolated Multimodal Judge (`**Visual Check:**`)
Whenever a step or outcome uses `**Visual Check:**`:
* **Strict Context Isolation:** `Judge.evaluate()` receives **only** the `claim` text, current `obs.treeText`, and current downscaled PNG screenshot (`driver.captureScreenshot()`). It receives **zero** prior step goals, action logs, or agent reasoning summaries—eliminating confirmation bias.
* **Verdict Schema:** `{ verdict: "holds" | "fails" | "inconclusive", evidence: string, confidence: number }`. Fails the step (`VISUAL_CHECK_FAILED`) unless `verdict === "holds"` with $\text{confidence} \ge 0.75$.

---

## 7. Driver Implementations (`playwright-core` & `agent-device`)

### 7.1 `WebDriverAdapter` (`src/drivers/web-playwright.ts`)
* Launches `chromium`, `firefox`, or `webkit` via `playwright-core`.
* Starts native Playwright tracing (`context.tracing.start({ screenshots: true, snapshots: true, sources: false })`) and wraps each `FLOW.md` step inside a named trace group so traces open cleanly in Playwright Trace Viewer.
* **ARIA Observation (`observe()`):** Uses Playwright's accessibility/ARIA snapshot APIs combined with a lightweight DOM walker to assign ephemeral `[ref=eN]` tags to interactive and landmark nodes, computing `inViewport` and `parentContext` (nearest `dialog`, `form`, `section[aria-label]`, or heading).
* **`StableLocator` Cascade (`executeLockedAction()`):**
  1. `page.getByTestId(loc.testId)` (if recorded and resolves to exactly 1 visible element)
  2. Scoped `parentLocator.getByRole(loc.role, { name: loc.name, exact: true })`
  3. Global `page.getByRole(loc.role, { name: loc.name, exact: true }).nth(loc.nth ?? 0)`
* **File Uploads (`upload_file`):** Uses Playwright's `fileChooser` event interceptor + `locator.setInputFiles(resolvedAssetPath)` so both native `<input type="file">` and custom button-triggered uploaders work seamlessly.

### 7.2 `MobileDriverAdapter` (`src/drivers/mobile-agent-device.ts`)
* Wraps Callstack's `agent-device` session lifecycle for iOS Simulators and Android Emulators.
* Normalizes mobile accessibility roles (`XCUIElementTypeButton` / `android.widget.Button` $\to$ `"button"`, `XCUIElementTypeTextField` / `android.widget.EditText` $\to$ `"textbox"`, `XCUIElementTypeSwitch` $\to$ `"switch"`) into the identical `SemanticNode` format used on Web.
* Maps `open` to deep links (`xcrun simctl openurl` / `adb shell am start -W -a android.intent.action.VIEW`), `click` to coordinate/element tap, `fill` to `agent-device` text entry, and `scroll` to directional swipe gestures.

---

## 8. CLI, Terminal UX & Local Web Studio (`flowpilot studio`)

### 8.1 CLI Reference & Exit Codes

```bash
# Scaffold flowpilot.config.yaml, flows/CONTEXT.md, sample skill/flow, and .mcp.json
npx flowpilot init

# Fast (<50ms) AST, frontmatter, asset, secret, and circular-skill linter
npx flowpilot validate [glob]

# Execute flows (defaults to --mode heal locally, --mode strict when CI=true)
npx flowpilot run [glob] [--mode strict|heal|record|off] [--headed] [--platform web|ios|android] [--shard 1/4]

# Inspect lockfile coverage, prose drift, or human-readable locator diffs
npx flowpilot lock status
npx flowpilot lock diff [flow]

# Open local Web Studio (FLOW.md + Lock Diff + embedded Playwright Trace Viewer)
npx flowpilot studio [--port 4400]

# Start Model Context Protocol (MCP) stdio server for AI coding agents
npx flowpilot mcp
```

#### Standardized Exit Codes
* `0`: All flows passed.
* `1`: Functional test failure (`ASSERTION_FAILED`, `EXPECTED_OUTCOME_FAILED`, `SKILL_POSTCONDITION_FAILED`, `VISUAL_CHECK_FAILED`, `EXPLORE_BUDGET_EXCEEDED`).
* `2`: Validation or environment error (`MARKDOWN_LINT_ERROR`, `CONFIG_SECRET_MISSING`, `ASSET_NOT_FOUND`, `SKILL_CIRCULAR_DEPENDENCY`).
* `3`: Lockfile strictness failure in CI (`CACHE_STALE`, `SKILL_CACHE_STALE`, `LOCK_DRIFT_DETECTED`, `LOCK_MISSING_IN_STRICT_MODE`).

### 8.2 Streaming Terminal UX
```text
 PASS  flows/checkout/b2b-tax-exempt-order.flow.md (3.9s)
  ⚡ 1. Log in as a standard customer                       [SKILL: login-customer · LOCKED]   (380ms)  0 LLM
  ⚡ 2. Open /products/standing-desk, choose Walnut...      [LOCKED · 4 actions]               (510ms)  0 LLM
  ⚡ 3. Open cart drawer, apply promo code B2B15...         [LOCKED · 3 actions]               (420ms)  0 LLM
  🩹 4. Apply tax exemption for "Global Relief Org"...     [SKILL: apply-tax-exemption · HEALED @ 3/4] (1.1s) 1 LLM
  👁️ 5. Visual Check: Confirm 15% B2B15 discount & $0 tax  [JUDGE: holds (0.97)]              (1.2s)   1 LLM
  ⚡ 6. Enter unique contact email and test credit card...  [LOCKED · 4 actions]               (290ms)  0 LLM
  ✓ Outcome: Current URL contains `/checkout/review`       [DOM ASSERT]                       (8ms)    0 LLM
  ✓ Outcome: "Place Order" button is visible and enabled   [DOM ASSERT]                       (11ms)   0 LLM
  💾 Updated lockfile: .flowpilot/lock/skills/billing/apply-tax-exemption.skill.lock.json

Summary: 1 passed · 2 LLM calls · 1 shared skill healed · 0 secrets exposed
Studio:  npx flowpilot studio .flowpilot/artifacts/run-20261129-1745
```

### 8.3 Local Web Studio (`flowpilot studio`)
Serves a lightweight single-page React dashboard on `http://localhost:4400` without reinventing browser timeline tooling:
* **Left Pane (`FLOW.md` & Skill Call Tree):** Displays the rendered Markdown steps with color-coded status pills (`Locked`, `Healed`, `Compiled`, `Visual Judge`, `Failed`), expandable nested skill steps, and a **Human-Readable Lock Diff** viewer (e.g., `button "Submit Tax Form" -> button "Verify Exemption"`).
* **Right Pane (Embedded Playwright Trace Viewer + AI Inspector):** Embeds the official open-source Playwright Trace Viewer (`trace.zip`) iframe for web runs (providing full DOM snapshots, action crosshairs, console logs, and network waterfalls out of the box), paired with a collapsible **AI Prompt/Verdict Inspector** showing redacted ARIA snapshots and `Visual Check` evidence.

---

## 9. Mainstream AI Coding Agent Integrations

### 9.1 Native MCP Server (`npx flowpilot mcp`)
Built on `@modelcontextprotocol/sdk` over stdio, compatible with **Claude Code, Cursor, Windsurf, OpenAI Codex CLI, Cline, and GitHub Copilot**. Exposes 6 focused, token-efficient tools:

| MCP Tool Name | Inputs | Purpose & Returned Payload |
| :--- | :--- | :--- |
| `flowpilot_get_catalog` | `{ flowsDir?: string }` | Returns merged `CONTEXT.md` rules and all indexed `*.skill.md` signatures (`name`, `description`, `inputs[]`) so coding agents reuse existing skills instead of duplicating setup steps. |
| `flowpilot_inspect_screen` | `{ urlOrDeepLink: string, useSkillSetup?: string }` | Optionally replays a setup skill (like `login-customer`), navigates to target URL/screen, and returns the compact `treeText` ARIA/AX snapshot so the agent writes accurate `FLOW.md` steps. |
| `flowpilot_validate` | `{ path?: string }` | Runs the $<50\text{ ms}$ AST/frontmatter/secret/asset linter and returns line-mapped diagnostics. |
| `flowpilot_run` | `{ flowPath: string, mode: "strict" \| "heal" \| "record" }` | Executes the flow and returns structured JSON step results, failure screenshots, current `treeText` on failure, and updated lockfile paths. |
| `flowpilot_diff_lock` | `{ lockPath?: string }` | Summarizes semantic changes in `.flowpilot/lock/**/*.lock.json` against `HEAD` so the agent verifies healed selectors align with intentional PR changes rather than masking an app regression. |
| `flowpilot_extract_skill` | `{ skillName: string, sourceFlow: string, stepRange: [number, number] }` | Extracts repeated steps from a `.flow.md` + `.flow.lock.json` into a reusable `*.skill.md` + `*.skill.lock.json`. |

### 9.2 Zero-API-Key Local Delegation via ACP (`provider: acp`)
When `ai.provider: acp` is configured in `flowpilot.config.yaml`, FlowPilot connects to the developer's already-authenticated local coding agent CLI (such as `claude` or `codex`) via `@agentclientprotocol/sdk` JSON-RPC over stdio. This allows engineers to compile new `FLOW.md` files and heal stale locks locally using their existing coding agent subscription—with zero separate `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` setup.

### 9.3 Auto-Generated Coding Agent Rules (`flowpilot init`)
`npx flowpilot init` writes:
1. `.mcp.json` registering the `flowpilot` stdio MCP server.
2. `.claude/skills/flowpilot/SKILL.md` and `.cursor/rules/flowpilot.mdc` (~30 lines) instructing coding agents on FlowPilot's folder conventions, reusing `flows/skills/*.skill.md`, using backticks for exact identifiers, and never running `--mode heal` to overwrite a legitimate product bug without checking `flowpilot_diff_lock`.

---

## 10. Comprehensive Acceptance Criteria (Definition of Done)

1. **AC-1 (Zero-Syntax Markdown Authoring):** A complete flow utilizing a fresh dynamic email, a secret credit card from `process.env`, a PDF file upload from `./assets/`, and a parameterized reusable login/billing skill executes and passes in both `heal` and `strict` modes with **zero** `${...}` expressions or CSS/XPath selectors in any `.md` file.
2. **AC-2 (Zero-LLM Deterministic CI Execution):** Running `flowpilot run --mode strict` on a locked flow (without `**Visual Check:**` steps) and without visual fallback outcomes, with all LLM API keys unset and outbound traffic to model providers blocked completes with exit code `0` and `0` model invocations, while still generating fresh unique emails on every run.
3. **AC-3 (Double-Gated Verification Before Lock Commit):**
   * If a flow's `## Expected Outcome` fails during `record` or `heal` mode, `.flowpilot/lock/` MUST NOT be created or modified on disk.
   * Every `DeterministicAssertion` generated by `OutcomeCompiler` must pass `driver.evaluateAssertion()` against the live session before being written to `compiledOutcomes`.
4. **AC-4 (Prose Drift Detection):** Modifying any literal value or step text inside `CONTEXT.md`, `*.skill.md`, or `*.flow.md` (for example changing `` `B2B15` `` to `` `B2B25` ``) causes `flowpilot run --mode strict` to fail immediately in $<200\text{ ms}$ with exit code `3` and error code `LOCK_DRIFT_DETECTED`.
5. **AC-5 (Prefix Replay & Shared Skill Single-Heal):**
   * When button #3 of a 4-action step is renamed in the UI, `--mode strict` replays actions 1–2 and fails at action 3 with `CACHE_STALE` (exit code `3`).
   * `--mode heal` replays actions 1–2 with 0 LLM calls, hands off to Explorer at action 3, verifies outcomes, and updates the lockfile.
   * If the renamed button lives inside a shared `*.skill.md` referenced by 3 flows, Flow #1 heals `*.skill.lock.json` and Flows #2 and #3 pass immediately with `0` LLM calls.
6. **AC-6 (Secret handling):** Given a declared secret, verify that its value does not occur in outbound LLM text requests, FlowPilot-controlled stdout/stderr, or lockfiles. Full traces and screenshots can contain secrets and are retained by default. Restrict their access and retention.
7. **AC-7 (Context-Isolated Visual Judge):** Spying on `Judge.evaluate()` during a `**Visual Check:**` step verifies the model payload contains only the judge rubric, `claim`, current `obs.treeText`, and current PNG buffer—with zero step history or Explorer reasoning.
8. **AC-8 (Static validation):** `flowpilot validate` reports deterministic structural errors with file and line information. Natural-language references are checked on a best-effort basis. Resolve and check actual skill calls, cycles, assets, and secret bindings before use. Measure validation on a documented fixture against the 100 ms target.
9. **AC-9 (MCP & Studio Integration):** `npx flowpilot mcp` passes `@modelcontextprotocol/inspector` schema validation, and `npx flowpilot studio` renders run artifacts alongside an interactive Playwright Trace Viewer iframe.

---

## 11. Phased Implementation Roadmap

### Phase 1: Markdown Compiler, Web Engine & Lockfile Core (Weeks 1–3)
* **Scope:**
  * Project setup (`tsup`, `vitest`, `zod`, `gray-matter`, `unified`, `remark-parse`, `playwright-core`, `ai`).
  * Workspace loader (`CONTEXT.md` inheritance chain, `*.skill.md` catalog indexer, asset cascade, cycle detection) and `flowpilot validate`.
  * `SecretVault` masking/unmasking + `ValueResolver` pure-TS generators.
  * `WebDriverAdapter` (Playwright ARIA snapshots, `StableLocator` cascade, file uploads, `trace.zip` recording).
  * `IntentBinder`, `Explorer` (bounded ARIA loop + on-demand vision), `OutcomeCompiler`, and Context-Isolated `Judge`.
  * `LockManager` + `Executor` supporting `strict`, `heal`, `record`, and `off` modes with granular SHA-256 invalidation.

### Phase 2: AI Coding Agent Ecosystem & Web Studio (Weeks 4–5)
* **Scope:**
  * `flowpilot mcp` stdio server (`@modelcontextprotocol/sdk`) implementing all 6 tools + `flowpilot init` agent rule generators (`.mcp.json`, Claude `SKILL.md`, Cursor `.mdc`).
  * `provider: acp` bridge (`@agentclientprotocol/sdk`) for zero-API-key delegation to local Claude Code / Codex sessions.
  * `flowpilot studio` local web server pairing `FLOW.md` step execution status and lockfile diffs with embedded Playwright Trace Viewer + JUnit XML / GitHub PR Markdown reporters.

### Phase 3: Mobile Engine (`agent-device`) & CI Scaling (Weeks 6–8)
* **Scope:**
  * `MobileDriverAdapter` wrapping Callstack's `agent-device` for iOS Simulators and Android Emulators under the identical `UIEngineDriver` contract.
  * `flowpilot_extract_skill` automated skill refactoring tool.
  * Parallel worker sharding (`--shard k/N`) and git-diff-aware flow selection (`--changed-since origin/main`).

---

## 12. Complete Reference Repository Structure

```text
flowpilot/
├── package.json
├── tsconfig.json
├── tsup.config.ts
├── src/
│   ├── cli/
│   │   ├── index.ts                    # CLI entrypoint (init, validate, run, lock, studio, mcp)
│   │   ├── commands/
│   │   │   ├── init.ts                 # Generates config, sample flows/skills, .mcp.json, agent rules
│   │   │   ├── validate.ts             # Fast static AST, asset, secret & skill cycle checker
│   │   │   ├── run.ts                  # Parallel/serial flow runner & exit code handler
│   │   │   ├── lock.ts                 # lock status & semantic lock diff commands
│   │   │   └── studio.ts               # Starts local Studio server
│   │   └── reporters/
│   │       ├── terminal.ts             # Streaming ANSI reporter
│   │       ├── junit.ts                # CI JUnit XML output
│   │       └── github-pr.ts            # GitHub Actions Job Summary & PR comment markdown
│   ├── compiler/
│   │   ├── schemas.ts                  # Zod schemas for config, frontmatter, compilation & lockfiles
│   │   ├── types.ts                    # AST, ValueSource, LockedAction, DeterministicAssertion types
│   │   ├── markdown-ast.ts             # gray-matter + remark-parse AST extractor with line numbers
│   │   ├── workspace-loader.ts         # CONTEXT.md merger, *.skill.md indexer & asset path resolver
│   │   ├── hasher.ts                   # Granular SHA-256 section, step, context & skill hashing
│   │   ├── intent-binder.ts            # Pre-flight structured LLM binder -> Slots & SkillCalls
│   │   └── outcome-compiler.ts         # Translates Outcomes/Postconditions -> verified DOM assertions
│   ├── runtime/
│   │   ├── executor.ts                 # Main flow/skill state machine (strict replay vs prefix-heal)
│   │   ├── lock-manager.ts             # Reads, validates drift, diffs and recoverably publishes *.lock.json
│   │   ├── secret-vault.ts             # Env loading, outbound prompt/log scrubbing & driver unmasking
│   │   └── value-resolver.ts           # Pure-TS generators (unique_email, uuid, phone, dates, assets)
│   ├── ai/
│   │   ├── model-factory.ts            # Vercel AI SDK provider router + ACP delegation adapter
│   │   ├── explorer.ts                 # Bounded ARIA/AX navigation loop + {{slot:...}} handling
│   │   ├── judge.ts                    # Context-isolated multimodal evaluator for "**Visual Check:**"
│   │   └── acp-bridge.ts               # @agentclientprotocol/sdk stdio client
│   ├── drivers/
│   │   ├── types.ts                    # UIEngineDriver, ScreenObservation, SemanticNode
│   │   ├── web-playwright.ts           # playwright-core adapter, ARIA snapshotter & trace groups
│   │   └── mobile-agent-device.ts      # Callstack agent-device adapter for iOS & Android
│   ├── mcp/
│   │   └── server.ts                   # @modelcontextprotocol/sdk server (6 tools)
│   └── studio/
│       ├── server.ts                   # Static + API server for run artifacts & lock diffs
│       └── ui/                         # Lightweight React UI + embedded Playwright Trace Viewer iframe
└── tests/
    ├── fixtures/
    │   ├── test-shop-web/              # Deterministic local test web app (cart, promo, file upload)
    │   └── sample-suite/               # Sample CONTEXT.md, skills/, and checkout/*.flow.md
    ├── compiler.test.ts                # Tests AST linter, cycle detection & granular hash drift (AC-4, AC-8)
    ├── executor-healing.test.ts        # Tests strict replay, prefix-heal & shared skill healing (AC-2, AC-3, AC-5)
    ├── secret-redaction.test.ts        # Verifies zero secret leakage across prompts/locks/logs (AC-6)
    └── judge-isolation.test.ts         # Verifies context isolation on Visual Check prompts (AC-7)
```