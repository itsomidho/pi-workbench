# Provider adapters

A provider adapter is an independent Pi package that registers a provider, discovers its models, and publishes accurate capabilities to Pi and `router/auto`.

## Workbench commands

| Command | Purpose |
| --- | --- |
| `piw adapter create <name> [destination] [--protocol <api>]` | Generate an adapter package with the selected API protocol. |
| `piw adapter check <path>` | Validate a local adapter package. |
| `piw adapter install <path>` | Install and register an adapter. |
| `piw adapter configure <provider>` | Save the provider’s local connection settings. |
| `piw adapter health <provider>` | Check endpoint connectivity and authentication. |
| `piw adapter models <provider>` | Query the adapter catalog. |
| `piw adapter list` | List providers with saved environment files. |
| `piw adapter remove <provider>` | Delete the local provider environment file; the adapter package stays installed. |
| `piw adapter help` | Show adapter command help. |
| `piw run --provider <provider> --model <model-id>` | Load a configured provider and select its model directly. |
| `piw run --list-models [search]` | List available models and exit. |

## Rules

- Adapter source defaults to `$HOME/.pi-adapters/pi-<name>`.
- The public provider name is the adapter name, for example `provider-name`.
- Credentials stay in the effective `providers` directory shown by `piw paths` (default: `$HOME/.config/pi-workbench/providers/<name>.env`).
- API keys are hidden during configuration and stored with mode `0600`.
- Never commit keys, OAuth state, private certificates, or real provider responses.
- Review third-party adapter source before installing it.

## Create a new adapter

```fish
piw adapter create example
```

This creates:

```text
$HOME/.pi-adapters/pi-example
```

If the destination already exists, creation stops safely. Do not recreate it; inspect and install the existing package instead.

### Select the API protocol

Creation uses a generic template; the provider name does not detect its API.
For a Chat Completions service such as Numes, use:

```bash
piw adapter create numes --protocol openai-completions
```

Supported choices are `openai-completions`, `openai-responses` (the backward-compatible default), and `anthropic-messages`. An optional destination can precede or follow the protocol option. The generated extension reads `manifest.protocol`, so changing that field updates its registration. Provider-specific catalog formats and capability metadata may still need customization.

Existing adapters are not migrated automatically; do not recreate an existing directory.

## Check and install

```fish
piw adapter check "$HOME/.pi-adapters/pi-example"
piw adapter install "$HOME/.pi-adapters/pi-example"
pi list
```

Installation validates the manifest, packages the adapter, installs it through Pi's package manager, and preserves the source directory. `pi list` shows packages, not model catalog entries.

## Configure credentials

```fish
piw adapter configure example
```

The command prompts for the public provider variables:

```text
EXAMPLE_BASE_URL
EXAMPLE_API_KEY
EXAMPLE_CA_CERT
```

The API key is hidden. The saved file is:

```text
$HOME/.config/pi-workbench/providers/example.env
```

It is mode `0600`. A private/self-signed service should use `*_CA_CERT`; do not disable TLS verification.

### Input and failure handling

`configure` hides the API key in an interactive terminal, including when multiple answers are pasted together. Terminal input history is disabled so later prompts cannot recall secrets. Ctrl+C cancels with exit code 130. Piped answers are read in prompt order (include an empty certificate line when not needed); incomplete input exits nonzero without replacing saved credentials. Avoid putting real keys in shell history.

`adapter check` runs both the package tests and manifest validation, stopping if either fails. Installation uses the exact archive from a private temporary directory. If Pi installation fails, source restoration runs before the failure is reported; if restoration itself fails, the error identifies the retained recovery directory. This source backup does not roll back global npm or Pi registration changes.

## Health and model discovery

```fish
piw adapter health example
piw adapter models example
```

`health` tests the provider endpoint. `models` queries the adapter catalog. A successful health check does not guarantee that Pi can select a model: the adapter must also be installed, and its model metadata must be compatible with the requested workflow.

The template supports:

- dynamic `/models` catalogs;
- dynamic custom paths such as `/v1/models`;
- static catalogs with `catalog.enabled: false` and a `models` array.

Dynamic adapters are queried during Pi startup and during explicit model refresh. `piw run --list-models` is the most useful end-to-end check because it loads saved provider credentials before starting Pi.

## Catalog resilience (newly generated adapters)

Generated extensions limit catalog requests, including response parsing, to five seconds. A successful response saves normalized model metadata under `$XDG_STATE_HOME/pi-workbench/catalogs` (default `~/.local/state/pi-workbench/catalogs`), with private directories and mode `0600` files. Raw responses and credentials are not stored. Cache filenames are scoped by a hash of the provider, endpoint, API key, catalog path, and protocol.

When discovery fails, a valid last-known-good catalog is used with a **stale catalog** warning and its timestamp. This keeps models selectable; it does not prove inference is available or pricing/capabilities are current. Explicit refresh cancellation is not replaced by a cached success. A first run without a cache still requires the catalog to be reachable. Delete the catalog files to clear saved metadata.

Existing independent adapter packages are **not migrated automatically**. Review and port the generated `src/catalog.mjs` helper and extension integration to them if needed; do not recreate or overwrite existing adapters. Health/model CLI checks remain live checks and do not use the fallback cache. When passed an adapter directory, they resolve saved credentials by the provider ID in its manifest, just as configuration does.

Workbench configure, health, and run commands now share quoted-value parsing: quotes and backslashes round-trip literally. Literal `\n` in a key or certificate path is not a line separator. Older incorrectly escaped values may need reconfiguration.

## Run with an adapter

Use `piw run`, not bare `pi`, for saved Workbench credentials:

```fish
cd "$HOME/projects/my-project"
# Replace model-id with an ID from the catalog.
piw run --provider example --model model-id
```

List every model visible to Pi:

```fish
piw run --list-models
```

Use the router:

```fish
PI_ROUTER_TRACE=1 piw run
```

Bare `pi --list-models` only works for a provider when its environment variables are already present in the shell. It does not automatically read Workbench `.env` files.

## Capability metadata

Each discovered model should report accurate values for:

```text
id
name
context window
max output tokens
tools
reasoning
vision
```

`router/auto` filters models by these values. A model can appear in `piw run --list-models` but still be rejected for a role that requires tools, reasoning, vision, or a larger context window.

## Remove or repair

Remove saved credentials only:

```fish
piw adapter remove example
```

The adapter package and source remain installed.

For an existing adapter:

```fish
piw adapter check "$HOME/.pi-adapters/pi-example"
piw adapter install "$HOME/.pi-adapters/pi-example"
piw adapter configure example
piw adapter health example
piw adapter models example
```

Do not edit Pi's `models.json` to register a dynamic Workbench adapter. The adapter extension and `piw run` are the source of truth.
