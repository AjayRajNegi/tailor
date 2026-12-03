# T0b.3 [SPIKE] Typst

- **Date:** 2026-12-03
- **Host:** macOS (darwin, arm64)
- **Typst:** 0.15.1
- **Poppler:** 26.11.0 (`pdftotext`, `pdfinfo`)

## Setup

```bash
brew install typst poppler
```

The repository `fonts/` directory was still empty, so this spike used a temporary
font directory. It copied one system font into that temporary directory and ran
Typst with system fonts disabled, which proves the `--font-path` mechanism.

```bash
TMP_DIR="$(mktemp -d)"
mkdir -p "$TMP_DIR/fonts"
cp /System/Library/Fonts/Supplemental/Arial.ttf "$TMP_DIR/fonts/Arial.ttf"
```

## Minimal document

`$TMP_DIR/resume.typ`:

```typ
#set document(title: "Jane Doe Resume", author: "Jane Doe")
#set page(paper: "us-letter", margin: 1in)
#set text(font: "Arial", size: 11pt, ligatures: false)
#set par(justify: false)

= Jane Doe

#link("mailto:jane.doe@example.com")[jane.doe\@example.com] | +1 555 010 0100 | Example City

== Summary

Fictional candidate profile used only to test PDF text extraction and ligature handling.

== Experience

*Example Corp* #h(1fr) 2024 - 2025 \
Software Engineer

- Built a small single-column resume layout.
- Verified text extraction and page count.
```

Notes from the first attempts:

- Typst interpreted `@example.com` in link text as a label reference. The `@`
  must be escaped as `\@`.
- `--pdf-standard ua-1` failed until the document had a title:
  `PDF/UA-1 error: missing document title`.

## Compile command

```bash
cd "$TMP_DIR"
typst compile \
  --font-path "$TMP_DIR/fonts" \
  --ignore-system-fonts \
  --pdf-standard ua-1 \
  resume.typ resume.pdf
```

Result: exit code 0.

## `pdfinfo` result

```text
Title:           Jane Doe Resume
Author:          Jane Doe
Creator:         Typst 0.15.1
Tagged:          yes
Pages:           1
Page size:       612 x 792 pts (letter)
PDF version:     1.7
```

`pdfinfo` reports exactly one page and a tagged PDF.

## `pdftotext` result

```bash
pdftotext -layout resume.pdf -
```

```text
Jane Doe
jane.doe@example.com | +1 555 010 0100 | Example City

Summary
Fictional candidate profile used only to test PDF text extraction and ligature handling.

Experience
Example Corp                                                                           2024 - 2025
Software Engineer
• Built a small single-column resume layout.
• Verified text extraction and page count.
```

The extracted text is in reading order, the name is first, the contact line is
readable, section headings are present, and the dates align with their entry.
List items extract with a normal bullet character (`U+2022`), not an icon.

Ligature/private-use check:

```bash
pdftotext -enc UTF-8 resume.pdf - \
  | perl -CSD -ne 'print "FOUND: $_" if /[\x{FB00}-\x{FB06}\x{E000}-\x{F8FF}]/; END { print "no ligature or private-use codepoints\n" }'
```

Observed:

```text
no ligature or private-use codepoints
```

## Findings

- Typst 0.15.1 supports `--pdf-standard ua-1`.
- PDF/UA-1 output requires `#set document(title: ...)`; otherwise compilation
  fails with an explicit error.
- `#set text(ligatures: false)` works and the tested `fi` text extracts cleanly.
- `--font-path` plus `--ignore-system-fonts` works for a bundled-font setup.
- The real project still needs actual font files in `fonts/`. This spike used a
  temporary copy of a system font, not a committed project font.
