/**
 * A certificate chain shaped like Apple's, made fresh for each test run, so
 * committed fixtures are signed and verified without Apple's key or a private
 * key in the repository. The verifier runs unchanged with this root in place
 * of Apple's: it checks the same chain length, the same Apple marker
 * extensions on the intermediate and leaf, and the ES256 signature.
 */
import {
  generateKeyPairSync,
  type KeyObject,
  sign,
  X509Certificate,
} from "node:crypto";
import {
  APP_STORE_APP_APPLE_ID,
  APP_STORE_BUNDLE_ID,
} from "../../service/store-catalog";
import { AppStoreVerifier } from "../app-store-verifier";
import sandboxTransaction from "./fixtures/app-store-sandbox-transaction.json";

// --- the little DER an X.509 certificate needs ---------------------------

const length = (n: number) =>
  n < 0x80
    ? Buffer.from([n])
    : n < 0x100
      ? Buffer.from([0x81, n])
      : Buffer.from([0x82, n >> 8, n & 0xff]);

const tlv = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
};

const sequence = (...parts: Buffer[]) => tlv(0x30, ...parts);

function oid(dotted: string) {
  const [first, second, ...rest] = dotted.split(".").map(Number);
  const bytes = [40 * first + second];
  for (const arc of rest) {
    const chunk = [arc & 0x7f];
    for (let value = arc >> 7; value > 0; value >>= 7) {
      chunk.unshift((value & 0x7f) | 0x80);
    }
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

const commonName = (cn: string) =>
  sequence(tlv(0x31, sequence(oid("2.5.4.3"), tlv(0x0c, Buffer.from(cn)))));

const utcTime = (date: Date) =>
  tlv(
    0x17,
    Buffer.from(`${date.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`),
  );

const TRUE = tlv(0x01, Buffer.from([0xff]));
const ECDSA_WITH_SHA256 = sequence(oid("1.2.840.10045.4.3.2"));

const extension = (id: string, value: Buffer, critical = false) =>
  sequence(oid(id), ...(critical ? [TRUE] : []), tlv(0x04, value));

const CERTIFICATE_AUTHORITY = extension("2.5.29.19", sequence(TRUE), true);
const NULL = Buffer.from([0x05, 0x00]);
/** Apple marks its WWDR intermediate and App Store leaf with these. */
const APPLE_INTERMEDIATE = extension("1.2.840.113635.100.6.2.1", NULL);
const APPLE_LEAF = extension("1.2.840.113635.100.6.11.1", NULL);

interface CertificateSpec {
  serial: number;
  subject: string;
  issuer: string;
  publicKey: KeyObject;
  issuerKey: KeyObject;
  extensions: Buffer[];
}

function certificate(spec: CertificateSpec): Buffer {
  const tbs = sequence(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.from([spec.serial])),
    ECDSA_WITH_SHA256,
    commonName(spec.issuer),
    sequence(
      utcTime(new Date("2020-01-01T00:00:00Z")),
      utcTime(new Date("2049-12-31T00:00:00Z")),
    ),
    commonName(spec.subject),
    spec.publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, sequence(...spec.extensions)),
  );
  const signature = sign("sha256", tbs, spec.issuerKey);
  return sequence(
    tbs,
    ECDSA_WITH_SHA256,
    tlv(0x03, Buffer.concat([Buffer.from([0]), signature])),
  );
}

// --- the chain -------------------------------------------------------------

export interface TestChain {
  /** The root to trust in place of Apple Root CA - G3. */
  rootPem: string;
  /** A JWS signed the way the App Store signs: ES256 with the x5c chain. */
  sign(payload: object): string;
}

export interface TestChainOptions {
  /** Leave out Apple's marker on the intermediate, as a non-Apple CA would. */
  plainIntermediate?: boolean;
}

const keyPair = () => generateKeyPairSync("ec", { namedCurve: "P-256" });

export function testChain(options: TestChainOptions = {}): TestChain {
  const root = keyPair();
  const intermediate = keyPair();
  const leaf = keyPair();
  const rootCertificate = certificate({
    serial: 1,
    subject: "Test Root",
    issuer: "Test Root",
    publicKey: root.publicKey,
    issuerKey: root.privateKey,
    extensions: [CERTIFICATE_AUTHORITY],
  });
  const intermediateCertificate = certificate({
    serial: 2,
    subject: "Test Intermediate",
    issuer: "Test Root",
    publicKey: intermediate.publicKey,
    issuerKey: root.privateKey,
    extensions: options.plainIntermediate
      ? [CERTIFICATE_AUTHORITY]
      : [CERTIFICATE_AUTHORITY, APPLE_INTERMEDIATE],
  });
  const leafCertificate = certificate({
    serial: 3,
    subject: "Test Leaf",
    issuer: "Test Intermediate",
    publicKey: leaf.publicKey,
    issuerKey: intermediate.privateKey,
    extensions: [APPLE_LEAF],
  });
  const x5c = [leafCertificate, intermediateCertificate, rootCertificate].map(
    (der) => der.toString("base64"),
  );
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");

  return {
    rootPem: new X509Certificate(rootCertificate).toString(),
    sign(payload) {
      const signingInput = `${encode({ alg: "ES256", x5c })}.${encode(payload)}`;
      const signature = sign("sha256", Buffer.from(signingInput), {
        key: leaf.privateKey,
        dsaEncoding: "ieee-p1363",
      });
      return `${signingInput}.${signature.toString("base64url")}`;
    },
  };
}

/** The production verifier, trusting `chain`'s root instead of Apple's. */
export const testVerifier = (chain: TestChain) =>
  new AppStoreVerifier({
    rootCertificates: [chain.rootPem],
    bundleId: APP_STORE_BUNDLE_ID,
    appAppleId: APP_STORE_APP_APPLE_ID,
    // Certificate dates are checked at the signing date, and nothing asks
    // Apple about revocation.
    onlineChecks: false,
  });

// --- fixtures ----------------------------------------------------------------

export type TransactionFixture = typeof sandboxTransaction &
  Record<string, unknown>;

/**
 * A sandbox purchase of Premium monthly as StoreKit 2 signed it on a device
 * (w7/m3), its identifiers, device data and dates replaced. Overrides make the
 * other shapes Apple sends: renewals, refunds, other products.
 */
export const aTransaction = (
  overrides: Record<string, unknown> = {},
): TransactionFixture => ({ ...sandboxTransaction, ...overrides });

/** Apple's renewal info for the fixture's subscription. */
export const aRenewalInfo = (overrides: Record<string, unknown> = {}) => ({
  originalTransactionId: sandboxTransaction.originalTransactionId,
  autoRenewProductId: sandboxTransaction.productId,
  productId: sandboxTransaction.productId,
  autoRenewStatus: 1,
  signedDate: sandboxTransaction.signedDate,
  environment: sandboxTransaction.environment,
  recentSubscriptionStartDate: sandboxTransaction.purchaseDate,
  renewalDate: sandboxTransaction.expiresDate,
  appAccountToken: sandboxTransaction.appAccountToken,
  ...overrides,
});

/** One App Store Server Notification, built around the recorded purchase. */
export interface NotificationFixture {
  notificationType: string;
  subtype?: string;
  /** Apple's subscription status in `data.status`. */
  status?: number;
  /** When Apple signed it; the readings inside are signed then too. */
  signedDate?: number;
  /** The recorded transaction's changes; null for no transaction. */
  transaction?: Record<string, unknown> | null;
  renewal?: Record<string, unknown> | null;
  /** In place of `data`, for a notification about no subscription. */
  instead?: Record<string, unknown>;
}

/** A sandbox notification as App Store Connect delivers it: its `signedPayload`. */
export function aNotification(
  signer: TestChain,
  fixture: NotificationFixture,
  notificationUUID: string,
): string {
  const signedDate =
    fixture.signedDate ?? sandboxTransaction.purchaseDate + 60_000;
  const data = fixture.instead
    ? undefined
    : {
        appAppleId: APP_STORE_APP_APPLE_ID,
        bundleId: APP_STORE_BUNDLE_ID,
        bundleVersion: "1.20261210.1",
        environment: "Sandbox",
        status: fixture.status,
        signedTransactionInfo:
          fixture.transaction === null
            ? undefined
            : signer.sign(aTransaction({ signedDate, ...fixture.transaction })),
        signedRenewalInfo:
          fixture.renewal === null || fixture.transaction === null
            ? undefined
            : signer.sign(aRenewalInfo({ signedDate, ...fixture.renewal })),
      };
  return signer.sign({
    notificationType: fixture.notificationType,
    subtype: fixture.subtype,
    notificationUUID,
    version: "2.0",
    signedDate,
    data,
    ...fixture.instead,
  });
}
