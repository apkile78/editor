# Building Editor extensions (0.26.0)

## Package layout

A package is a ZIP containing exactly two files:

- `editor-extension.json`: the package manifest.
- The single JavaScript entry file named by `entry` in the manifest.

The package manifest has format version 1:

```json
{
  "format": "editor-extension",
  "manifestVersion": 1,
  "id": "example.hello",
  "name": "Hello Extension",
  "version": "1.0.0",
  "description": "Adds a sample command.",
  "entry": "main.js",
  "permissions": ["commands"]
}
```

IDs use lowercase letters, digits, dots, and hyphens. Versions use semantic versioning. The entry script must assign an object to `globalThis.EditorExtensionPackage` with an `activate(api)` method and an optional `deactivate()` method.

## Host API

`api.registerCommand({ id, title, description? }, handler)` registers a command in Editor's command palette. The command is namespaced to the extension. `api.log(message)` sends a bounded diagnostic message to the host.

The only package permissions currently supported are:

- `commands`: permits command registration.
- `network`: permits outgoing HTTPS and WSS requests from the sandbox.

All grants are opt-in and default to unchecked. Unsupported permissions are rejected rather than silently granted.

## Isolation and limitations

The entry script runs in an iframe with `sandbox="allow-scripts"`, an opaque origin, and a restrictive Content Security Policy. The package has no direct API for project files, Editor IndexedDB, parent-page DOM, UI panel injection, or runtime execution. The current format does not support ESM imports, npm packages, additional package files, or remote package installation.

Installed package source and grants are stored locally in IndexedDB. Removing a package deletes its local record. There is no signed marketplace or publisher identity verification in this release; inspect package source before installing. Browser sandboxing reduces access but cannot promise immunity from browser implementation vulnerabilities.
