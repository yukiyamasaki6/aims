# Contributing

Thank you for your interest in contributing to this project! We welcome contributions from everyone, whether it's reporting bugs, suggesting features, or submitting pull requests.

## About this repository

AIMS is a [pnpm workspace](https://pnpm.io/workspaces) monorepo. See the [README](README.md) for the product overview and tech stack.

### Repository Structure

```
aims/
├── docs/          # Project documentation
├── apps/
│   ├── web/           # Next.js frontend
│   │   ├── src/
│   │   │   ├── app/           # Entry points (App Router pages, wiring, Service Worker)
│   │   │   ├── signals/ storage/ server/ action/ ui/ shell/ session/
│   │   │   │                  # Foundations that know no business concepts
│   │   │   ├── teams/ account/ content/ rounds/ history/
│   │   │   │                  # Capabilities, each exposing one public face (index.ts)
│   │   │   ├── messages/      # UI text catalog
│   │   │   ├── routes.ts      # Route table
│   │   │   └── database-types.ts  # Types generated from the database
│   │   ├── structure.json     # Allowed dependencies between units (see docs/architecture.md)
│   │   └── tests/
│   │       └── e2e/           # E2E tests
│   └── account-deletion-log/  # Cloudflare Worker that records account deletions outside Supabase
├── supabase/      # Local Supabase config
│   ├── docs/          # Seed-data reference
│   ├── migrations/    # Database migrations
│   └── tests/         # pgTAP tests
├── scripts/       # Repository-wide scripts (local setup)
├── recovery/      # Incident recovery: runbook, specs, scripts, and their tests
└── .github/       # Issue templates, CI/CD workflows
```

## Development workflow

### Prerequisites

- [Node.js](https://nodejs.org/) (Version specified in [.node-version](.node-version))
- [pnpm](https://pnpm.io/)
- [Docker](https://www.docker.com/) (Required for running local Supabase)

### Setup

1. Clone the repository:
    ```bash
    git clone https://github.com/yukiyamasaki6/aims.git
    ```
2. Navigate to the project directory:
    ```bash
    cd aims
    ```
3. Install dependencies:
    ```bash
    pnpm install
    ```
4. Ensure the Docker engine is running.
5. Create the environment files and start the local Supabase environment:
    ```bash
    pnpm setup:env
    ```

### Using an AI Coding Agent (Optional)

To let AI agents read issues and create PRs via CLI, install and authenticate the [GitHub CLI (`gh`)](https://cli.github.com/):

```bash
gh auth login
```

### Managing Local Supabase

1. Ensure the Docker engine is running.
2. Start the local Supabase environment:
    ```bash
    pnpm db:start
    ```
    This provides local Postgres, Auth, and Supabase Studio at `http://127.0.0.1:54323`
3. When database schemas or migrations are updated, regenerate TypeScript types:
    ```bash
    pnpm db:types
    ```
4. Stop the local Supabase instance when you are done:
    ```bash
    pnpm db:stop
    ```

### Local Supabase in a git worktree

A linked git worktree (`git worktree add`) uses its own local Supabase environment, separate from other directories.

1. Create the environment files and start the worktree's local Supabase environment:
    ```bash
    pnpm setup:env
    ```
    Studio and Mailpit use the ports set as `SUPABASE_STUDIO_PORT` and `SUPABASE_LOCAL_SMTP_PORT` in the root `.env`, instead of 54323 and 54324.
2. Before removing the worktree, stop its local Supabase instance and delete its data:
    ```bash
    pnpm db:stop --no-backup
    ```

### Development & Testing

1. Create a new branch:
    ```bash
    git checkout -b feat/my-feature-branch
    ```
2. Make your changes in the codebase.
3. Verify your changes using the appropriate check:

    | Target | Command (URL) | What it verifies |
    | :--- | :--- | :--- |
    | Isolated UI component logic | `pnpm test` | Runs Vitest to verify unit logic and rendering in isolation |
    | DB schema, RLS, triggers, and app contracts | `pnpm test:db` | Runs pgTAP tests against the local DB to verify schemas and security rules, then checks the app's request samples and rule cases against the DB and that the generated types match the DB |
    | Multi-screen user flows | `pnpm test:e2e` | Runs Playwright to verify end-to-end flows (uses Mailpit for email-based steps) |
    | Manual visual inspection | `pnpm preview` (`http://localhost:3000`) | Builds the app and starts it to check the UI directly in the browser (no dev server; behavior under Strict Mode's double invocation is not guaranteed) |
    | Database records inspection | `pnpm db:start` (`http://localhost:54323`) | Inspects Supabase tables and auth records via Supabase Studio |
    | Outgoing email inspection | `pnpm db:start` (`http://localhost:54324`) | Inspects confirmation/reset emails via Mailpit |
4. Run lint, type checks, SQL lint, and unit tests to ensure code quality:
    ```bash
    pnpm validate
    ```
    If lint/formatting errors occur, fix them automatically:
    ```bash
    pnpm lint:fix
    ```
5. Push your branch to GitHub:
    ```bash
    git push origin feat/my-feature-branch
    ```
6. If needed, check the preview deployment:
    ```bash
    gh workflow run deploy-preview.yml -f branch=feat/my-feature-branch
    ```
    This deploys your branch and rebuilds the shared preview database, erasing its data (requires write access). The preview URL is in the run log.

### Submitting Pull Requests

1. Open a Pull Request toward `main`.
2. Ensure that your PR title follows the Conventional Commits specification.
    Format: `<type>(<scope>): <description>`

    Example: `feat(score-ui): Implement score input components`

    Types:
     - `feat`: New features
     - `fix`: Bug fixes
     - `perf`: Performance improvements without changing behavior
     - `refactor`: Code changes without adding features or fixing bugs
     - `design`: Visual/UI-only changes (styling, layout, component appearance) without adding features or fixing bugs
     - `docs`: Documentation changes
     - `test`: Adding or updating tests
     - `ci`: CI configuration or script changes
     - `chore`: Build task, dependency, or config updates
     - `revert`: Reverts a previous commit
3. Fill out the PR description using the [provided template](.github/pull_request_template.md).
4. Merge using **Squash and merge** (local commit messages are completely flexible).

## Creating issues

You can use both **English** and **Japanese** for issue titles and descriptions.
Every issue uses the [Create Issue template](.github/ISSUE_TEMPLATE/issue.md) and is attached directly to its milestone.

### Epic (Parent Issue)
Add the `Type: Epic` label only when a feature needs multiple PRs — never for unrelated issues sharing just a topic.

### Sub-issue (Child Issue)
No template. Create from the parent Epic's issue page using the "Create sub-issue" button.
