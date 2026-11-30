//! Port mapping lifecycle against fake routers on localhost.

use std::convert::Infallible;
use std::fmt::Write as _;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use hearthgate_upnp::{Options, Protocol, Router, Wanted, run};
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper_util::rt::TokioIo;
use tokio::net::{TcpListener, UdpSocket};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

type Log = Arc<Mutex<Vec<String>>>;

/// How the fake UPnP router behaves; tests change it to act out a reboot.
struct Fake {
    /// WAN services listed in the description: (service type, control path).
    services: Vec<(&'static str, &'static str)>,
    /// Control paths that answer every action with 401 Invalid Action.
    dead: Vec<&'static str>,
    public_ip: &'static str,
}

type FakeState = Arc<Mutex<Fake>>;

const WAN_IP: &str = "urn:schemas-upnp-org:service:WANIPConnection:1";
const WAN_PPP: &str = "urn:schemas-upnp-org:service:WANPPPConnection:1";

/// A UPnP router: answers SSDP searches and SOAP calls, logging each
/// action as `Action PROTO PORT` and as `PATH Action PROTO PORT`.
async fn fake_igd(public_ip: &'static str) -> (SocketAddr, Log) {
    let (ssdp, log, _) = fake_igd_with(Fake {
        services: vec![(WAN_IP, "/ctl/IPConn")],
        dead: Vec::new(),
        public_ip,
    })
    .await;
    (ssdp, log)
}

async fn fake_igd_with(fake: Fake) -> (SocketAddr, Log, FakeState) {
    let log: Log = Arc::default();
    let state: FakeState = Arc::new(Mutex::new(fake));
    let http = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let http_port = http.local_addr().unwrap().port();
    let ssdp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let ssdp_addr = ssdp.local_addr().unwrap();
    tokio::spawn(async move {
        let mut buf = [0u8; 1024];
        loop {
            let Ok((n, from)) = ssdp.recv_from(&mut buf).await else {
                return;
            };
            if String::from_utf8_lossy(&buf[..n]).starts_with("M-SEARCH") {
                let reply = format!(
                    "HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\
                     LOCATION: http://127.0.0.1:{http_port}/rootDesc.xml\r\n\r\n"
                );
                let _ = ssdp.send_to(reply.as_bytes(), from).await;
            }
        }
    });
    let log2 = Arc::clone(&log);
    let state2 = Arc::clone(&state);
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = http.accept().await else {
                return;
            };
            let log = Arc::clone(&log2);
            let state = Arc::clone(&state2);
            tokio::spawn(async move {
                let service = hyper::service::service_fn(move |req: hyper::Request<Incoming>| {
                    let log = Arc::clone(&log);
                    let state = Arc::clone(&state);
                    async move {
                        let path = req.uri().path().to_owned();
                        let action = req
                            .headers()
                            .get("soapaction")
                            .and_then(|v| v.to_str().ok())
                            .and_then(|v| v.trim_matches('"').split('#').nth(1))
                            .unwrap_or("")
                            .to_owned();
                        let body = req.into_body().collect().await.unwrap().to_bytes();
                        let body = String::from_utf8_lossy(&body).into_owned();
                        let field = |name: &str| {
                            body.split(&format!("<{name}>"))
                                .nth(1)
                                .and_then(|r| r.split('<').next())
                                .unwrap_or("")
                                .to_owned()
                        };
                        let fake = state.lock().unwrap();
                        let mut status = 200;
                        let xml = if path == "/rootDesc.xml" {
                            let mut services = String::new();
                            for (t, c) in &fake.services {
                                let _ = write!(
                                    services,
                                    "<service><serviceType>{t}</serviceType>\
                                     <controlURL>{c}</controlURL></service>"
                                );
                            }
                            format!(
                                r#"<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device>
                            <friendlyName>Fake Router</friendlyName><deviceList><device><deviceList><device>
                            <serviceList>{services}</serviceList>
                            </device></deviceList></device></deviceList></device></root>"#
                            )
                        } else if fake.dead.contains(&path.as_str()) {
                            status = 500;
                            "<s:Envelope><s:Body><s:Fault><detail><UPnPError>\
                             <errorCode>401</errorCode><errorDescription>Invalid Action</errorDescription>\
                             </UPnPError></detail></s:Fault></s:Body></s:Envelope>"
                                .to_owned()
                        } else {
                            let entry = format!(
                                "{action} {} {}",
                                field("NewProtocol"),
                                field("NewExternalPort")
                            );
                            let mut log = log.lock().unwrap();
                            log.push(format!("{path} {entry}"));
                            log.push(entry);
                            format!(
                                "<s:Envelope><s:Body><u:{action}Response>\
                                 <NewExternalIPAddress>{}</NewExternalIPAddress>\
                                 </u:{action}Response></s:Body></s:Envelope>",
                                fake.public_ip
                            )
                        };
                        let mut resp = hyper::Response::new(Full::new(Bytes::from(xml)));
                        *resp.status_mut() = hyper::StatusCode::from_u16(status).unwrap();
                        Ok::<_, Infallible>(resp)
                    }
                });
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service)
                    .await;
            });
        }
    });
    (ssdp_addr, log, state)
}

/// A NAT-PMP router granting every request.
async fn fake_natpmp() -> (SocketAddr, Log) {
    let log: Log = Arc::default();
    let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let addr = socket.local_addr().unwrap();
    let log2 = Arc::clone(&log);
    tokio::spawn(async move {
        let mut buf = [0u8; 64];
        loop {
            let Ok((n, from)) = socket.recv_from(&mut buf).await else {
                return;
            };
            let op = buf[1];
            let mut reply = vec![0, 128 + op, 0, 0, 0, 0, 0, 1];
            if op == 0 {
                reply.extend_from_slice(&[198, 51, 100, 7]);
            } else if n >= 12 {
                let port = u16::from_be_bytes([buf[4], buf[5]]);
                let life = u32::from_be_bytes([buf[8], buf[9], buf[10], buf[11]]);
                log2.lock().unwrap().push(format!(
                    "{} {port} {life}",
                    if op == 1 { "UDP" } else { "TCP" }
                ));
                reply.extend_from_slice(&buf[4..6]);
                reply.extend_from_slice(&buf[6..8]);
                reply.extend_from_slice(&buf[8..12]);
            }
            let _ = socket.send_to(&reply, from).await;
        }
    });
    (addr, log)
}

async fn wait_for(log: &Log, entry: &str) {
    for _ in 0..100 {
        if log.lock().unwrap().iter().any(|l| l == entry) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("{entry} never happened: {:?}", log.lock().unwrap());
}

#[tokio::test]
async fn upnp_mappings_follow_the_public_ports() {
    let (ssdp, log) = fake_igd("198.51.100.4").await;
    let router = Arc::new(Router::default());
    let (tx, rx) = watch::channel(Wanted {
        enabled: true,
        ports: vec![(443, Protocol::Tcp), (51820, Protocol::Udp)],
    });
    let stop = CancellationToken::new();
    let task = tokio::spawn(run(
        Arc::clone(&router),
        rx,
        Options {
            ssdp,
            natpmp: None,
            search_wait: Duration::from_secs(2),
            ..Options::default()
        },
        stop.clone(),
    ));
    wait_for(&log, "AddPortMapping TCP 443").await;
    wait_for(&log, "AddPortMapping UDP 51820").await;
    let status = router.status();
    assert_eq!(status.method, Some("upnp"));
    assert_eq!(status.public_ip, "198.51.100.4".parse().ok());
    assert!(!status.double_nat);
    assert!(status.router.unwrap().starts_with("Fake Router"));
    assert!(status.mappings.iter().all(|m| m.active));

    // Deleting an interface closes its port on the router.
    tx.send_replace(Wanted {
        enabled: true,
        ports: vec![(443, Protocol::Tcp)],
    });
    wait_for(&log, "DeletePortMapping UDP 51820").await;

    // Stopping Hearthgate removes the rest.
    stop.cancel();
    task.await.unwrap();
    wait_for(&log, "DeletePortMapping TCP 443").await;
}

#[tokio::test]
async fn nat_pmp_when_there_is_no_upnp_and_double_nat_is_detected() {
    // Nothing answers SSDP on this port.
    let silent = UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let ssdp = silent.local_addr().unwrap();
    let (natpmp, log) = fake_natpmp().await;
    let router = Arc::new(Router::default());
    let (tx, rx) = watch::channel(Wanted {
        enabled: true,
        ports: vec![(8443, Protocol::Tcp)],
    });
    let stop = CancellationToken::new();
    let task = tokio::spawn(run(
        Arc::clone(&router),
        rx,
        Options {
            ssdp,
            natpmp: Some(natpmp),
            search_wait: Duration::from_millis(300),
            ..Options::default()
        },
        stop.clone(),
    ));
    wait_for(&log, "TCP 8443 3600").await;
    assert_eq!(router.status().method, Some("nat-pmp"));
    // Turning it off removes the mapping (lifetime 0).
    tx.send_replace(Wanted::default());
    wait_for(&log, "TCP 8443 0").await;
    stop.cancel();
    task.await.unwrap();

    // A router whose public address is private sits behind another NAT.
    let (ssdp, _log) = fake_igd("100.64.12.1").await;
    let router = Arc::new(Router::default());
    let (_tx, rx) = watch::channel(Wanted {
        enabled: true,
        ports: vec![(443, Protocol::Tcp)],
    });
    let stop = CancellationToken::new();
    let task = tokio::spawn(run(
        Arc::clone(&router),
        rx,
        Options {
            ssdp,
            natpmp: None,
            search_wait: Duration::from_secs(2),
            ..Options::default()
        },
        stop.clone(),
    ));
    for _ in 0..100 {
        if router.status().public_ip.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(router.status().double_nat);
    stop.cancel();
    task.await.unwrap();
}

fn start(
    ssdp: SocketAddr,
    refresh: Duration,
) -> (Arc<Router>, CancellationToken, watch::Sender<Wanted>) {
    let router = Arc::new(Router::default());
    let (tx, rx) = watch::channel(Wanted {
        enabled: true,
        ports: vec![(443, Protocol::Tcp)],
    });
    let stop = CancellationToken::new();
    tokio::spawn(run(
        Arc::clone(&router),
        rx,
        Options {
            ssdp,
            natpmp: None,
            search_wait: Duration::from_millis(500),
            refresh,
        },
        stop.clone(),
    ));
    (router, stop, tx)
}

#[tokio::test]
async fn recovers_when_the_router_reboots_with_a_new_control_address() {
    let (ssdp, log, fake) = fake_igd_with(Fake {
        services: vec![(WAN_IP, "/ctl/IPConn")],
        dead: Vec::new(),
        public_ip: "198.51.100.4",
    })
    .await;
    let (router, stop, _tx) = start(ssdp, Duration::from_millis(400));
    wait_for(&log, "/ctl/IPConn AddPortMapping TCP 443").await;

    // The router reboots: its old control address now answers
    // "Invalid Action", and the service lives somewhere else.
    {
        let mut f = fake.lock().unwrap();
        f.services = vec![(WAN_IP, "/ctl/new")];
        f.dead = vec!["/ctl/IPConn"];
    }
    wait_for(&log, "/ctl/new AddPortMapping TCP 443").await;
    for _ in 0..40 {
        let s = router.status();
        if s.mappings.iter().all(|m| m.active) && s.error.is_none() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let s = router.status();
    assert!(s.mappings.iter().all(|m| m.active), "{s:?}");
    assert_eq!(s.error, None);
    stop.cancel();
}

#[tokio::test]
async fn redoes_forwards_a_rebooted_router_forgot() {
    let (ssdp, log) = fake_igd("198.51.100.4").await;
    let (_router, stop, _tx) = start(ssdp, Duration::from_millis(300));
    wait_for(&log, "AddPortMapping TCP 443").await;
    log.lock().unwrap().clear();
    // Without any error, the regular check adds it again.
    wait_for(&log, "AddPortMapping TCP 443").await;
    stop.cancel();
}

#[tokio::test]
async fn prefers_the_wan_service_that_works() {
    let (ssdp, log, _fake) = fake_igd_with(Fake {
        services: vec![(WAN_IP, "/ctl/IP"), (WAN_PPP, "/ctl/PPP")],
        dead: vec!["/ctl/IP"],
        public_ip: "198.51.100.4",
    })
    .await;
    let (router, stop, _tx) = start(ssdp, Duration::from_secs(300));
    wait_for(&log, "/ctl/PPP AddPortMapping TCP 443").await;
    assert_eq!(router.status().public_ip, "198.51.100.4".parse().ok());
    stop.cancel();
}

#[tokio::test]
async fn try_again_redoes_discovery_and_forwards() {
    let (ssdp, log, fake) = fake_igd_with(Fake {
        services: vec![(WAN_IP, "/ctl/IPConn")],
        dead: vec!["/ctl/IPConn"],
        public_ip: "198.51.100.4",
    })
    .await;
    let (router, stop, _tx) = start(ssdp, Duration::from_secs(300));
    // The router refuses: the error shows, with the next automatic try.
    for _ in 0..100 {
        if router.status().next_retry.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let s = router.status();
    assert_eq!(
        s.error.as_deref(),
        Some("the router refused: Invalid Action (error 401)")
    );
    assert!(s.next_retry.is_some());
    assert!(s.mappings.iter().all(|m| !m.active));

    // The router is fine again; "Try again" doesn't wait for the backoff.
    fake.lock().unwrap().dead.clear();
    let s = router.retry(Duration::from_secs(10)).await;
    assert!(
        log.lock()
            .unwrap()
            .iter()
            .any(|l| l == "AddPortMapping TCP 443")
    );
    assert!(s.mappings.iter().all(|m| m.active), "{s:?}");
    assert_eq!(s.error, None);
    assert_eq!(s.next_retry, None);
    stop.cancel();
}
