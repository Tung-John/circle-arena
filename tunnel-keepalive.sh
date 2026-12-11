#!/bin/bash
# Keeps a localtunnel alive with a fixed subdomain; restarts it when the public URL stops answering.
PORT=${1:-3939}
SUB=${2:-circle-arena-vt}
URL="https://$SUB.loca.lt"
while true; do
  lt --port "$PORT" --local-host 127.0.0.1 --subdomain "$SUB" > /tmp/lt-keepalive.out 2>&1 &
  LT=$!
  sleep 6
  while kill -0 $LT 2>/dev/null; do
    code=$(curl -s -m 10 -o /dev/null -w "%{http_code}" -H "bypass-tunnel-reminder: 1" "$URL/")
    if [ "$code" != "200" ]; then echo "$(date +%T) health $code, restarting"; break; fi
    sleep 20
  done
  kill $LT 2>/dev/null
  sleep 2
done
