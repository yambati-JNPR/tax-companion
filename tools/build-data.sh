#!/bin/sh
# Rebuild public/data/*.json from the official PDFs.
# Usage: tools/build-data.sh <act.pdf> <rules2026.pdf> <rules1962.pdf>
set -e
cd "$(dirname "$0")/.."
[ $# -eq 3 ] && { pdftotext -layout "$1" source/act.txt; pdftotext -layout "$2" source/rules2026.txt; pdftotext -layout "$3" source/rules1962.txt; }
python3 -I tools/parse_book.py act source/act.txt public/data/act.json "Income-tax Act, 2025 (as amended by Finance Act, 2026)" section
python3 -I tools/parse_book.py rules2026 source/rules2026.txt public/data/rules2026.json "Income-tax Rules, 2026" rule
python3 -I tools/parse_book.py rules1962 source/rules1962.txt public/data/rules1962.json "Income-tax Rules, 1962" rule
