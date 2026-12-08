#!/bin/sh
# A fake thoth-embed (protocol 1) for tests. $1 is the model folder: the program records its pid in `pids` there and
# answers each request line with the line in `query` or `passage` (by the request's kind). A missing file: no answer.
echo $$ >> "$1/pids"
while read -r line; do
  case "$line" in
    *'"kind":"query"'*) cat "$1/query" ;;
    *) cat "$1/passage" ;;
  esac
done
