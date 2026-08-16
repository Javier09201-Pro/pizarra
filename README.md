# Pizarra

A real-time collaborative whiteboard for retrospectives and quick diagrams. No accounts required, no heavy setup – just share a link and start drawing together.

![Status](https://img.shields.io/badge/status-active-brightgreen) ![License](https://img.shields.io/badge/license-MIT-blue) ![Stack](https://img.shields.io/badge/stack-Node.js%20%2B%20WebSocket%20%2B%20SQLite-black)

## What is Pizarra?

Traditional whiteboard tools are heavy, require accounts, and store everything on third‑party servers. Pizarra removes that friction: create a room with a short code, invite participants with a link, and collaborate in real time using sticky notes, freehand drawing, shapes, arrows, and voting – all without registration.

## Key Features

- **Link‑based rooms** with short, easy‑to‑share codes and optional read‑only role
- **Rich object set**: sticky notes, text, freehand strokes, arrows, rectangles, ellipses
- **Live cursors and presence** – see who is in the room and what they’re doing
- **Dot voting** with per‑participant limits and automatic tally
- **Retrospective timer** visible to everyone
- **Group selection and multi‑drag** with lasso
- **Export to PNG** and re‑importable JSON

## Current Tech Stack

- **Backend**: Node.js, `ws` for WebSocket, SQLite for persistence (no external services)
- **Frontend**: Canvas 2D for high‑performance rendering, Zustand for state management, plain JavaScript/TypeScript served from `public/`
- **No build step** for the client – just run and open the browser

> **Note**: This project was originally planned with Next.js + Supabase, but the current implementation uses a self‑contained Node.js server with SQLite for simplicity and zero external dependencies. See `docs/DECISIONES.md` for the rationale.

## Quick Start

```bash
git clone https://github.com/<usuario>/02-pizarra.git && cd 02-pizarra
npm install
npm run dev          # server runs on http://localhost:3100
