#!/bin/sh
# Runs in the network namespace of the box: the browser may reach the internet, never the host or private networks.
set -e
for t in iptables ip6tables; do $t -P OUTPUT DROP; $t -F OUTPUT; $t -A OUTPUT -o lo -j ACCEPT; $t -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT; done
iptables -A OUTPUT -p udp --dport 53 -j ACCEPT
iptables -A OUTPUT -p tcp --dport 53 -j ACCEPT
for n in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 224.0.0.0/3; do iptables -A OUTPUT -d $n -j REJECT; done
iptables -A OUTPUT -p tcp -m multiport --dports 80,443 -j ACCEPT
iptables -A OUTPUT -p udp --dport 443 -j ACCEPT
iptables -A OUTPUT -j REJECT
echo "netguard ready"
exec sleep infinity
