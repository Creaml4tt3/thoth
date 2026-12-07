#!/bin/sh
# A fake thoth-embed that reads its requests and never answers.
echo $$ >> "$1/pids"
exec sleep 30
