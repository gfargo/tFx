#!/usr/bin/env node
import process from 'node:process'

// React runs in production mode unless asked otherwise. Tests import the app
// directly and keep development mode.
process.env['NODE_ENV'] ??= 'production'

// The command line checks its flags, then whether it has the terminal it
// needs (see cli.tsx), so a mistyped flag in a script is named as such.
await import('./cli.js')
