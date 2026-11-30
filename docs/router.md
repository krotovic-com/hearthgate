# Router port forwarding

Hearthgate can keep your router's port forwards in line with your public interfaces.

```toml
[router]
upnp = true
```

Off by default, because any program on your network can use UPnP. When on, Hearthgate asks your router, with UPnP IGD or NAT-PMP, to forward each public interface's ports to this machine. Forwards are renewed before their lease ends, removed when an interface goes away, and removed when Hearthgate stops. Settings, Router shows the router, your public address and each forward. If the router's own public address is private, another router or your provider's carrier-grade NAT sits in front of it, and the dashboard warns that forwarded ports may stay unreachable.

## When the router reboots

A router that restarts forgets its forwards, and may come back with a different address for its UPnP service. Hearthgate checks the router every five minutes and redoes the forwards, so they come back on their own. When the router stops answering, or refuses in a way that means it changed ("Invalid Action", for example), Hearthgate looks for it again straight away, then after 10 seconds, 30 seconds, 1, 2 and every 5 minutes until it answers. If the router lists more than one WAN connection, Hearthgate uses the one that has a public address.

While forwarding fails, Settings, Router shows the error, when Hearthgate will try next, and a **Try again** button that looks for the router and redoes every forward at once (`POST /api/v1/router/retry`).
