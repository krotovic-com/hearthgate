# Containers and stacks

Hearthgate can also run containers for you, replacing tools like Portainer for a typical home server:

```toml
[[containers]]
name = "whoami"                    # its name in Docker and in the internal DNS
image = "traefik/whoami:v1.10"
# running = true
# command = ["--port", "8080"]
env = { TZ = "Europe/Prague" }
volumes = ["/srv/whoami:/data", "whoami-cache:/cache:ro"]
# publish = ["127.0.0.1:8081:80"]  # host ports; rarely needed
# devices = ["/dev/dri"]           # host devices, /dev/host[:/dev/container[:rwm]]
# groups = ["993"]                 # extra groups, by number or name
# restart = "unless-stopped"       # or "always", "on-failure", "no"

[[stacks]]
name = "notes"                     # the Compose project name
env = { POSTGRES_PASSWORD = "change-me" }   # written to the stack's .env
compose = """
services:
  app:
    image: ghcr.io/example/notes:2
  db:
    image: postgres:17
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    volumes: ["db:/var/lib/postgresql/data"]
volumes:
  db: {}
"""
```

Containers and the containers of stacks join a Docker network called `hearthgate`. Hearthgate reaches them there, so to publish one, add a `docker` service with `network = "hearthgate"` and a route, with no host ports published. The dashboard's Add container form can add that service for you. Stack containers are named `STACK-SERVICE-1`, such as `notes-app-1`.

- `devices` passes host devices into the container, and `groups` adds groups to its process so it can open them. For hardware transcoding in Plex or Jellyfin with an Intel or AMD GPU, use `devices = ["/dev/dri"]` and add the render group by number (`getent group render` on the server prints it), since a name only works if the image's own `/etc/group` has it. Only paths under `/dev` are accepted.
- A changed container is recreated; one removed from the state is removed (its volumes stay). A container that exits on its own is left to its restart policy.
- Stacks run with the `docker compose` command (install the Compose plugin), from files Hearthgate keeps in `/var/lib/hearthgate/stacks/NAME`. Removing a stack runs `docker compose down`, which keeps named volumes.
- Hearthgate never touches containers it didn't create. If a container with the same name already exists, it reports a problem instead.
- Images are pulled when missing. **Update** in the dashboard (or `hearthgate docker update NAME`) pulls the newest image and recreates the container if it changed. **Check for updates** asks the registries without changing anything; nothing is ever updated without you asking.
- Containers, Logs shows a container's output with search, CPU, memory and restarts.
- Containers don't count as the local network: with the firewall on they reach this machine only on public ports, and the dashboard never accepts them. See [Firewall](firewall.md) to allow a host port.
- VPN devices reach containers too: devices with full access reach the `hearthgate` network, and managed containers get names like `whoami.home.internal`.

## Private images

To run images from a private registry, such as your own images on GitHub (`ghcr.io`), store a login for the registry under **Settings, Registries**. Managed containers and stacks use it for every pull, update and update check from then on. No `docker login` is needed.

For GitHub, create a [classic personal access token](https://github.com/settings/tokens/new?scopes=read:packages&description=Hearthgate) with only the `read:packages` scope, then store:

| Registry | User name | Password or access token |
|---|---|---|
| `ghcr.io` | your GitHub user name | the token |

Other registries work the same way: `docker.io` for Docker Hub (with an access token), or a host with its port, such as `registry.lan:5000`. Storing a login again replaces the old one, for example when a token expires. From the command line:

```sh
sudo -u hearthgate hearthgate docker login ghcr.io -u YOUR-GITHUB-USER   # paste the token
sudo -u hearthgate hearthgate docker registries
sudo -u hearthgate hearthgate docker logout ghcr.io
```

Logins never go into the configuration, its history, exports or the API's answers. They are kept in the data directory (`secrets/registries.json`, readable only by Hearthgate) and are part of [backups](backups.md). Stacks get them through a Docker client configuration Hearthgate writes next to them (`secrets/docker/config.json`); logins you made with `docker login` as the `hearthgate` user keep working there too.

When a registry refuses a pull, the problem shown for the container or stack says whether a login is missing or the stored one was refused.

To only follow existing containers and never create any, set `docker.manage = false` in the bootstrap file; `docker.enabled = false` turns Docker off entirely.
