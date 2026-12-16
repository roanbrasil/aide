import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import {
  probeCloudTools,
  saveCloudTunnel,
  listCloudTunnels,
  removeCloudTunnel,
  buildTunnelCommand,
  buildLocalConnectionUri,
  probeLocalTcpPort,
  listTunnelStatuses,
} from "../dist/index.js";

test("Cloud Tunnels builds safe argv commands for SSH, AWS SSM, GCP IAP, Kubernetes, and Cloudflare", () => {
  const ssh = buildTunnelCommand({
    id: "bastion-pg",
    name: "Bastion PG",
    cloud: "private-vpc",
    tunnelType: "ssh",
    databaseType: "postgres",
    localPort: 15432,
    remoteHost: "db.internal",
    remotePort: 5432,
    bastionHost: "bastion.client.com",
    bastionUser: "fde",
  });
  assert.equal(ssh.bin, "ssh");
  assert.ok(ssh.args.includes("127.0.0.1:15432:db.internal:5432"));
  assert.ok(ssh.args.includes("fde@bastion.client.com"));

  const ssm = buildTunnelCommand({
    id: "aws-rds",
    name: "AWS RDS",
    cloud: "aws",
    tunnelType: "aws_ssm",
    databaseType: "postgres",
    localPort: 15433,
    remoteHost: "mydb.rds.amazonaws.com",
    remotePort: 5432,
    targetInstance: "i-0123456789abcdef0",
    region: "us-east-1",
  });
  assert.equal(ssm.bin, "aws");
  assert.ok(ssm.args.includes("AWS-StartPortForwardingSessionToRemoteHost"));
  assert.ok(ssm.args.includes("i-0123456789abcdef0"));

  const iap = buildTunnelCommand({
    id: "gcp-sql",
    name: "GCP Cloud SQL",
    cloud: "gcp",
    tunnelType: "gcp_iap",
    databaseType: "mysql",
    localPort: 13306,
    remoteHost: "10.0.0.5",
    remotePort: 3306,
    targetInstance: "sql-bastion-1",
    gcpProject: "client-prod",
    gcpZone: "us-central1-a",
  });
  assert.equal(iap.bin, "gcloud");
  assert.ok(iap.args.includes("start-iap-tunnel"));

  const k8s = buildTunnelCommand({
    id: "k8s-redis",
    name: "K8s Redis",
    cloud: "kubernetes",
    tunnelType: "kubectl",
    databaseType: "redis",
    localPort: 16379,
    remoteHost: "redis",
    remotePort: 6379,
    namespace: "data",
    k8sTarget: "svc/redis-master",
  });
  assert.equal(k8s.bin, "kubectl");
  assert.ok(k8s.args.includes("svc/redis-master"));

  const cf = buildTunnelCommand({
    id: "cf-pg",
    name: "Cloudflare PG",
    cloud: "cloudflare",
    tunnelType: "cloudflared",
    databaseType: "postgres",
    localPort: 15434,
    remoteHost: "pg.client.internal",
    remotePort: 5432,
  });
  assert.equal(cf.bin, "cloudflared");
  assert.equal(buildLocalConnectionUri(cf.bin ? { id: "cf-pg", name: "CF", cloud: "cloudflare", tunnelType: "cloudflared", databaseType: "postgres", localPort: 15434, remoteHost: "pg.client.internal", remotePort: 5432, databaseName: "claims" } : null), "postgresql://USER@127.0.0.1:15434/claims");
});

test("Cloud Tunnels persists .aide/tunnels.yaml, probes local TCP ports, and detects installed cloud CLIs", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-tunnels-test-"));
  const tcpServer = net.createServer();
  await new Promise((r) => tcpServer.listen(0, "127.0.0.1", r));
  const openPort = tcpServer.address().port;

  try {
    const tools = probeCloudTools();
    assert.ok(tools.length >= 9);

    saveCloudTunnel(rootDir, {
      id: "local-pg-test",
      name: "Local PG Test",
      cloud: "aws",
      tunnelType: "aws_ssm",
      databaseType: "postgres",
      localPort: openPort,
      remoteHost: "rds.internal",
      remotePort: 5432,
      targetInstance: "i-12345",
      databaseName: "prod",
    });

    assert.equal(listCloudTunnels(rootDir).length, 1);
    assert.equal(await probeLocalTcpPort(openPort), true);

    const statuses = await listTunnelStatuses(rootDir);
    assert.equal(statuses.length, 1);
    assert.equal(statuses[0].localPortOpen, true);
    assert.equal(statuses[0].connectionUri, `postgresql://USER@127.0.0.1:${openPort}/prod`);

    assert.equal(removeCloudTunnel(rootDir, "local-pg-test"), true);
    assert.equal(listCloudTunnels(rootDir).length, 0);
  } finally {
    await new Promise((r) => tcpServer.close(r));
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
