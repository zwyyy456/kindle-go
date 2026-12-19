#!/bin/sh
# Only the Kindle alias and the local endpoint of the same TCP connection.
set -eu
umask 077
cd "${WB_RUN_DIR:-$(dirname "$0")}"
alias_ip=10.254.254.1

# Log counts only. The policy and DROP counters can include unrelated traffic.
counters() {
    table="$(iptables -n -v -x -L "$1")" || return 1
    stats="$(printf '%s\n' "$table" | awk -v chain="$1" -v phase="$2" -v src="$src" -v dst="$alias_ip" '
        /^Chain / { policy=$4; sub(/\)$/, "", policy); packets=$5+0; next }
        $4=="all" || $4=="tcp" {
            dev=(chain=="INPUT" ? $6 : $7)
            if (dev!="lo" && dev!="*") next
            forward=($8==src && $9==dst && /dpt:8797([[:space:]]|$)/)
            reverse=($8==dst && $9==src && /spt:8797([[:space:]]|$)/)
            if ($3=="ACCEPT" && dev=="lo") {
                if (forward) requests+=$1
                if (reverse) replies+=$1
            }
            if ($3!="DROP" && $3!="REJECT") next
            if (($8!="0.0.0.0/0" && $8!=src && $8!=dst) ||
                ($9!="0.0.0.0/0" && $9!=src && $9!=dst)) next
            if (/[ds]pt:/ && !/[ds]pt:8797([[:space:]]|$)/) next
            blocked=1; drops+=$1
        }
        END {
            if (policy!="ACCEPT" && policy!="DROP") exit 1
            printf "Loopback %s %s: policy=%s policy_pkts=%.0f drop_pkts=%.0f request_pkts=%.0f reply_pkts=%.0f filter=%d", phase,chain,policy,packets,drops,requests,replies,(blocked || policy=="DROP")
        }')" || return 1
    echo "$stats" >&2
    case "$stats" in *filter=1) echo filter ;; esac
}

rule() {
    case "$2" in
        input|input-reply) chain=INPUT; iface=-i ;;
        output|output-reply) chain=OUTPUT; iface=-o ;;
        *) return 1 ;;
    esac
    case "$2" in
        *-reply)
            iptables "$1" "$chain" "$iface" lo -s "$alias_ip/32" -d "$src/32" -p tcp --sport 8797 --tcp-flags ACK ACK -j ACCEPT ;;
        *)
            iptables "$1" "$chain" "$iface" lo -s "$src/32" -d "$alias_ip/32" -p tcp --dport 8797 -j ACCEPT ;;
    esac
}

remove_rules() {
    failed=0
    for entry in output-reply output input-reply input; do
        marker="loopback.rule.$entry"
        # The previous package recorded its single INPUT rule here.
        if [ "$entry" = input ]; then marker=loopback.rule; fi
        [ -f "$marker" ] || continue
        src="$(cat "$marker")"
        case "$src" in "$alias_ip"|127.0.0.1) ;; *) return 1 ;; esac
        if rule -D "$entry"; then
            rm -f "$marker"
            echo "Loopback: removed $entry" >&2
        else
            failed=1
        fi
    done
    return "$failed"
}

case "$1" in
    remove) remove_rules; exit $? ;;
    before|allow|after|finish) ;;
    *) exit 1 ;;
esac
route="$(ip -4 route get "$alias_ip")" || exit 1
case " $route " in
    *" dev lo "*) ;;
    *) echo "Loopback: route is not local" >&2; exit 1 ;;
esac
src="$(echo "$route" | awk '{for(i=1;i<NF;i++) if($i=="src"){print $(i+1);exit}}')"
case "$src" in
    "$alias_ip"|127.0.0.1) echo "Loopback: route dev lo src $src" >&2 ;;
    *) echo "Loopback: unknown source" >&2; exit 1 ;;
esac
input="$(counters INPUT "$1")" || exit 1
output="$(counters OUTPUT "$1")" || exit 1
[ "$1" = allow ] || exit 0
[ -n "$input$output" ] || { echo "Loopback: no matching drop policy or rule" >&2; exit 1; }

# Install only on chains that might drop the connection, including the SYN-ACK.
for entry in input input-reply output output-reply; do
    case "$entry" in
        input*) [ -n "$input" ] || continue ;;
        output*) [ -n "$output" ] || continue ;;
    esac
    marker="loopback.rule.$entry"
    if [ "$entry" = input ]; then marker=loopback.rule; fi
    [ ! -e "$marker" ] || exit 1
    echo "$src" >"$marker"
    if ! rule -I "$entry"; then
        rm -f "$marker"
        remove_rules
        exit 1
    fi
    echo "Loopback: temporary $entry lo TCP 8797" >&2
done
