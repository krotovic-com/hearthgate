//! Logins for private image registries, such as GitHub's `ghcr.io`.
//!
//! Logins live in the data directory (`secrets/registries.json`, readable
//! only by Hearthgate), never in the desired state, so they stay out of the
//! configuration, its history and exports. Managed containers send them
//! with each pull and update check. Stacks get a Docker client
//! configuration with them (`secrets/docker/config.json`), which the
//! `docker compose` command reads through `DOCKER_CONFIG`.

use std::collections::BTreeMap;
use std::fmt;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use bollard::auth::DockerCredentials;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// The logins, relative to the data directory.
pub const FILE: &str = "secrets/registries.json";
/// The Docker client configuration for `docker compose`, relative to the
/// data directory.
pub const DOCKER_CONFIG_DIR: &str = "secrets/docker";
/// Docker Hub's name.
pub const DOCKER_HUB: &str = "docker.io";
/// The key Docker Hub's login has in a Docker client configuration.
const DOCKER_HUB_KEY: &str = "https://index.docker.io/v1/";
const MAX_USERNAME: usize = 256;
const MAX_PASSWORD: usize = 4096;

/// A login for one registry.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Login {
    /// The registry's host, with its port if it has one, such as `ghcr.io`.
    pub registry: String,
    pub username: String,
    /// A password or access token.
    pub password: String,
}

impl fmt::Debug for Login {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Login")
            .field("registry", &self.registry)
            .field("username", &self.username)
            .field("password", &"<hidden>")
            .finish()
    }
}

impl Login {
    /// Checks the login and normalises its registry.
    pub fn new(registry: &str, username: &str, password: &str) -> Result<Self, String> {
        let registry = normalize(registry)?;
        let username = username.trim();
        if username.is_empty() {
            return Err("enter the user name".into());
        }
        if username.len() > MAX_USERNAME || username.chars().any(char::is_control) {
            return Err("that doesn't look like a user name".into());
        }
        let password = password.trim();
        if password.is_empty() {
            return Err("enter the password or access token".into());
        }
        if password.len() > MAX_PASSWORD || password.chars().any(char::is_control) {
            return Err("that doesn't look like a password or access token".into());
        }
        Ok(Self {
            registry,
            username: username.to_owned(),
            password: password.to_owned(),
        })
    }

    fn credentials(&self) -> DockerCredentials {
        DockerCredentials {
            username: Some(self.username.clone()),
            password: Some(self.password.clone()),
            serveraddress: Some(config_key(&self.registry).to_owned()),
            ..DockerCredentials::default()
        }
    }
}

/// A registry's name as written by people (`https://ghcr.io/`, `GHCR.IO`,
/// `index.docker.io`) in the form Hearthgate keeps it (`ghcr.io`,
/// `docker.io`).
pub fn normalize(input: &str) -> Result<String, String> {
    let lower = input.trim().to_ascii_lowercase();
    let mut rest = lower.as_str();
    for scheme in ["https://", "http://"] {
        rest = rest.strip_prefix(scheme).unwrap_or(rest);
    }
    // `https://index.docker.io/v1/` and `ghcr.io/` both mean the host.
    let host = rest.split_once('/').map_or(rest, |(h, _path)| h).to_owned();
    if host.is_empty() {
        return Err("enter the registry, such as ghcr.io".into());
    }
    let (name, port) = match host.rsplit_once(':') {
        Some((name, port)) => (name, Some(port)),
        None => (host.as_str(), None),
    };
    let name_ok = !name.is_empty()
        && name.len() <= 253
        && name.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        });
    let port_ok = port.is_none_or(|p| p.parse::<u16>().is_ok_and(|p| p > 0));
    if !name_ok || !port_ok {
        return Err(format!("{input:?} is not a registry host, such as ghcr.io"));
    }
    Ok(match host.as_str() {
        "index.docker.io"
        | "registry-1.docker.io"
        | "registry.hub.docker.com"
        | "hub.docker.com" => DOCKER_HUB.to_owned(),
        _ => host,
    })
}

/// The registry an image comes from: `ghcr.io` for
/// `ghcr.io/me/app:1`, and Docker Hub for `nginx` or `me/app`.
#[must_use]
pub fn registry_of(image: &str) -> String {
    match image.split_once('/') {
        Some((first, _)) if first.contains('.') || first.contains(':') || first == "localhost" => {
            normalize(first).unwrap_or_else(|_| first.to_ascii_lowercase())
        }
        _ => DOCKER_HUB.to_owned(),
    }
}

/// The key of a registry's login in a Docker client configuration.
fn config_key(registry: &str) -> &str {
    if registry == DOCKER_HUB {
        DOCKER_HUB_KEY
    } else {
        registry
    }
}

/// The logins stored in a data directory.
#[derive(Debug, Clone)]
pub struct Registries {
    file: PathBuf,
    config_dir: PathBuf,
}

impl Registries {
    #[must_use]
    pub fn new(data_dir: &Path) -> Self {
        Self {
            file: data_dir.join(FILE),
            config_dir: data_dir.join(DOCKER_CONFIG_DIR),
        }
    }

    /// Every login, by registry. A missing file means none.
    pub fn list(&self) -> std::io::Result<Vec<Login>> {
        match std::fs::read(&self.file) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| {
                std::io::Error::other(format!("cannot read {}: {e}", self.file.display()))
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e),
        }
    }

    /// The login for a registry, if one is stored.
    pub fn get(&self, registry: &str) -> std::io::Result<Option<Login>> {
        Ok(self.list()?.into_iter().find(|l| l.registry == registry))
    }

    /// Stores a login, replacing the registry's old one.
    pub fn set(&self, login: Login) -> std::io::Result<()> {
        let mut all = self.list()?;
        all.retain(|l| l.registry != login.registry);
        all.push(login);
        self.save(all)
    }

    /// Removes a registry's login. Returns whether there was one.
    pub fn remove(&self, registry: &str) -> std::io::Result<bool> {
        let mut all = self.list()?;
        let before = all.len();
        all.retain(|l| l.registry != registry);
        if all.len() == before {
            return Ok(false);
        }
        self.save(all)?;
        Ok(true)
    }

    fn save(&self, mut all: Vec<Login>) -> std::io::Result<()> {
        all.sort_by(|a, b| a.registry.cmp(&b.registry));
        let text = serde_json::to_string_pretty(&all).map_err(std::io::Error::other)?;
        write_private(&self.file, &text)
    }

    /// Credentials for pulling `image`, if its registry has a login.
    pub fn credentials_for(&self, image: &str) -> std::io::Result<Option<DockerCredentials>> {
        Ok(self.get(&registry_of(image))?.map(|l| l.credentials()))
    }

    /// Writes the Docker client configuration for `docker compose` and
    /// returns its directory, for `DOCKER_CONFIG`. Without logins it removes
    /// it and returns `None`, so Compose reads the usual configuration.
    ///
    /// Logins from the usual configuration (`$DOCKER_CONFIG` or
    /// `~/.docker`), such as one made with `docker login`, are kept where
    /// they are stored in the file itself, and so are its CLI plugins.
    pub fn docker_config(&self) -> std::io::Result<Option<PathBuf>> {
        let logins = self.list()?;
        let file = self.config_dir.join("config.json");
        if logins.is_empty() {
            match std::fs::remove_file(&file) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
                _ => return Ok(None),
            }
        }
        let usual = std::env::var_os("DOCKER_CONFIG")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| Path::new(&h).join(".docker")))
            .filter(|dir| *dir != self.config_dir);
        let config = merged_config(usual.as_deref(), &logins);
        let text = serde_json::to_string_pretty(&config).map_err(std::io::Error::other)?;
        if std::fs::read_to_string(&file).ok().as_deref() != Some(text.as_str()) {
            write_private(&file, &text)?;
        }
        Ok(Some(self.config_dir.clone()))
    }
}

/// A Docker client configuration with `logins`, plus the logins stored in
/// the usual configuration at `usual` and its CLI plugins.
fn merged_config(usual: Option<&Path>, logins: &[Login]) -> Value {
    let mut auths = Map::new();
    let mut plugins = Vec::new();
    if let Some(dir) = usual {
        let existing: Option<Value> = std::fs::read(dir.join("config.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok());
        if let Some(Value::Object(old)) = existing.as_ref().and_then(|c| c.get("auths")) {
            for (key, entry) in old {
                if entry.get("auth").is_some_and(Value::is_string) {
                    auths.insert(key.clone(), entry.clone());
                }
            }
        }
        if let Some(Value::Array(dirs)) =
            existing.as_ref().and_then(|c| c.get("cliPluginsExtraDirs"))
        {
            plugins.extend(dirs.iter().cloned());
        }
        let own = dir.join("cli-plugins");
        if own.is_dir() {
            plugins.push(Value::String(own.to_string_lossy().into_owned()));
        }
    }
    let ours: BTreeMap<&str, String> = logins
        .iter()
        .map(|l| {
            (
                config_key(&l.registry),
                STANDARD.encode(format!("{}:{}", l.username, l.password)),
            )
        })
        .collect();
    for (key, auth) in ours {
        auths.insert(key.to_owned(), json!({ "auth": auth }));
    }
    let mut config = json!({ "auths": auths });
    if !plugins.is_empty() {
        config["cliPluginsExtraDirs"] = Value::Array(plugins);
    }
    config
}

/// Writes a file only Hearthgate can read, atomically, creating its
/// directory (also private) if needed.
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write as _;
    use std::os::unix::fs::{DirBuilderExt as _, OpenOptionsExt as _};
    if let Some(dir) = path.parent() {
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&tmp)?;
    f.write_all(text.as_bytes())?;
    f.sync_all()?;
    std::fs::rename(&tmp, path)
}

/// Whether a pull's error says the registry refused access.
#[must_use]
pub fn refused(error: &str) -> bool {
    let lower = error.to_ascii_lowercase();
    [
        "unauthorized",
        "denied",
        "authentication required",
        "forbidden",
    ]
    .iter()
    .any(|w| lower.contains(w))
}

/// Adds a hint to a failed pull's error when the registry refused it.
#[must_use]
pub fn explain_refusal(error: &str, registry: &str, has_login: bool) -> Option<String> {
    if !refused(error) {
        return None;
    }
    Some(if has_login {
        format!(
            "{error}. The registry refused the login stored for {registry}: check it in \
             Settings, Registries (the token may have expired or lack access to this image)"
        )
    } else {
        format!(
            "{error}. If the image is private, add a login for {registry} in Settings, \
             Registries"
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_registries() {
        assert_eq!(normalize("ghcr.io").unwrap(), "ghcr.io");
        assert_eq!(normalize(" https://GHCR.io/ ").unwrap(), "ghcr.io");
        assert_eq!(
            normalize("https://index.docker.io/v1/").unwrap(),
            "docker.io"
        );
        assert_eq!(
            normalize("registry.local:5000").unwrap(),
            "registry.local:5000"
        );
        assert_eq!(normalize("localhost:5000").unwrap(), "localhost:5000");
        assert!(normalize("").is_err());
        assert!(normalize("ghcr .io").is_err());
        assert!(normalize("ghcr.io:99999").is_err());
        assert!(normalize("-bad.io").is_err());
    }

    #[test]
    fn finds_an_images_registry() {
        assert_eq!(registry_of("ghcr.io/me/app:1"), "ghcr.io");
        assert_eq!(registry_of("GHCR.IO/me/app"), "ghcr.io");
        assert_eq!(registry_of("nginx"), "docker.io");
        assert_eq!(registry_of("me/app:2"), "docker.io");
        assert_eq!(registry_of("docker.io/library/nginx"), "docker.io");
        assert_eq!(registry_of("localhost:5000/app"), "localhost:5000");
        assert_eq!(registry_of("localhost/app"), "localhost");
        assert_eq!(
            registry_of("registry.local:5000/a/b@sha256:00"),
            "registry.local:5000"
        );
    }

    #[test]
    fn checks_logins() {
        assert!(Login::new("ghcr.io", "", "x").is_err());
        assert!(Login::new("ghcr.io", "me", " ").is_err());
        assert!(Login::new("ghcr.io", "me", "a\nb").is_err());
        let l = Login::new("https://ghcr.io", " me ", " tok ").unwrap();
        assert_eq!(
            (
                l.registry.as_str(),
                l.username.as_str(),
                l.password.as_str()
            ),
            ("ghcr.io", "me", "tok")
        );
        assert!(!format!("{l:?}").contains("tok"));
    }

    #[test]
    fn stores_logins_privately() {
        use std::os::unix::fs::PermissionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let r = Registries::new(dir.path());
        assert_eq!(r.list().unwrap(), Vec::new());
        assert!(r.credentials_for("ghcr.io/me/app").unwrap().is_none());
        r.set(Login::new("ghcr.io", "me", "one").unwrap()).unwrap();
        r.set(Login::new("ghcr.io", "me", "two").unwrap()).unwrap();
        r.set(Login::new("docker.io", "hub", "three").unwrap())
            .unwrap();
        let all = r.list().unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].registry, "docker.io");
        let mode = std::fs::metadata(dir.path().join(FILE))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
        let c = r.credentials_for("ghcr.io/me/app:1").unwrap().unwrap();
        assert_eq!(c.password.as_deref(), Some("two"));
        let hub = r.credentials_for("me/private").unwrap().unwrap();
        assert_eq!(hub.serveraddress.as_deref(), Some(DOCKER_HUB_KEY));
        assert!(r.remove("ghcr.io").unwrap());
        assert!(!r.remove("ghcr.io").unwrap());
        assert_eq!(r.list().unwrap().len(), 1);
    }

    #[test]
    fn writes_a_docker_config_for_compose() {
        let dir = tempfile::tempdir().unwrap();
        let usual = tempfile::tempdir().unwrap();
        std::fs::create_dir(usual.path().join("cli-plugins")).unwrap();
        std::fs::write(
            usual.path().join("config.json"),
            r#"{"auths":{"old.example":{"auth":"b2xkOnB3"},"ghcr.io":{"auth":"c3RhbGU="},"helper.example":{}},"credsStore":"pass"}"#,
        )
        .unwrap();
        let logins = [
            Login::new("ghcr.io", "me", "tok").unwrap(),
            Login::new("docker.io", "hub", "pw").unwrap(),
        ];
        let config = merged_config(Some(usual.path()), &logins);
        assert_eq!(
            config["auths"]["ghcr.io"]["auth"],
            STANDARD.encode("me:tok")
        );
        assert_eq!(
            config["auths"][DOCKER_HUB_KEY]["auth"],
            STANDARD.encode("hub:pw")
        );
        assert_eq!(config["auths"]["old.example"]["auth"], "b2xkOnB3");
        assert!(config["auths"].get("helper.example").is_none());
        assert!(config.get("credsStore").is_none());
        assert_eq!(
            config["cliPluginsExtraDirs"][0],
            usual.path().join("cli-plugins").to_string_lossy().as_ref()
        );

        let r = Registries::new(dir.path());
        assert_eq!(r.docker_config().unwrap(), None);
        r.set(logins[0].clone()).unwrap();
        let config_dir = r.docker_config().unwrap().unwrap();
        let text = std::fs::read_to_string(config_dir.join("config.json")).unwrap();
        assert!(text.contains(&STANDARD.encode("me:tok")));
        r.remove("ghcr.io").unwrap();
        assert_eq!(r.docker_config().unwrap(), None);
        assert!(!config_dir.join("config.json").exists());
    }

    #[test]
    fn explains_refused_pulls() {
        let e = "Head \"https://ghcr.io/v2/me/app/manifests/1\": unauthorized";
        assert!(
            explain_refusal(e, "ghcr.io", false)
                .unwrap()
                .contains("add a login for ghcr.io")
        );
        assert!(
            explain_refusal(e, "ghcr.io", true)
                .unwrap()
                .contains("refused the login")
        );
        assert!(explain_refusal("no such host", "ghcr.io", false).is_none());
    }
}
