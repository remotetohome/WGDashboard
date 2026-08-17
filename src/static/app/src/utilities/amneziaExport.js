/*
 * Builders for the AmneziaVPN app's import formats.
 *
 * The AmneziaVPN app cannot import a QR code containing base64(JSON): its scanner runs every
 * frame through ImportController::parseQrCodeChunk (amnezia-client,
 * client/core/controllers/selfhosted/importController.cpp), which base64url-decodes the frame
 * leniently — characters outside A-Za-z0-9_- are silently skipped, so the + and / emitted by
 * btoa corrupt the payload — and expects the app's own QR grammar:
 *
 *   base64url( [int16 magic=1984][uint8 chunkCount][uint8 chunkId][uint32 sliceLength][payload slice, max 850 bytes] )
 *
 * (all integers big-endian, matching QDataStream defaults; see qrCodeUtils.cpp in amnezia-client)
 *
 * The payload is qCompress(JSON): a 4-byte big-endian uncompressed-length prefix followed by a
 * zlib stream. The JSON is the app's import shape, where containers[].awg.last_config holds a
 * *serialized JSON string* — the app rejects raw wg-quick text there — whose `config` field
 * carries the actual wg-quick configuration. The same qCompressed payload, base64url-encoded
 * behind a vpn:// prefix, is the app's paste-import format.
 */

const QR_MAGIC = 1984
const QR_CHUNK_SIZE = 850
const AWG_REQUIRED = ["Jc", "Jmin", "Jmax", "S1", "S2", "H1", "H2", "H3", "H4"]
const AWG_OPTIONAL = ["S3", "S4", "I1", "I2", "I3", "I4", "I5"]

export function amneziaVpnExportSupported(){
	return typeof CompressionStream !== "undefined"
}

const parseConf = (confText) => {
	const kv = {}
	for (const raw of confText.split("\n")){
		const line = raw.trim()
		if (!line || line.startsWith("[") || line.startsWith("#")) continue
		const m = line.match(/^([A-Za-z0-9]+)\s*=\s*(.+)$/)
		if (m) kv[m[1]] = m[2].trim()
	}
	return kv
}

// Mirrors ImportController::extractWireGuardConfig, so the emitted JSON is indistinguishable
// from a configuration the app imported itself.
const buildImportJson = (confText, name) => {
	const kv = parseConf(confText)
	const endpoint = kv["Endpoint"] || ""
	const endpointMatch = endpoint.match(/^\[?([^\]\s]+?)\]?:(\d+)$/)
	if (!endpointMatch) throw new Error(`Endpoint missing or unparseable: '${endpoint}'`)
	const host = endpointMatch[1]
	const port = endpointMatch[2]
	for (const required of ["PrivateKey", "Address", "PublicKey"]){
		if (!kv[required]) throw new Error(`required field missing: ${required}`)
	}
	const lastConfig = {
		config: confText,
		hostName: host,
		port: parseInt(port),
		client_priv_key: kv["PrivateKey"],
		client_ip: kv["Address"],
		server_pub_key: kv["PublicKey"]
	}
	const psk = kv["PresharedKey"] || kv["PreSharedKey"]
	if (psk) lastConfig.psk_key = psk
	if (kv["PersistentKeepalive"]) lastConfig.persistent_keep_alive = kv["PersistentKeepalive"]
	lastConfig.allowed_ips = (kv["AllowedIPs"] || "").split(", ")
	// The app's importer falls back to its platform default when MTU is absent; bake the mobile
	// default so behaviour does not depend on where the import runs.
	lastConfig.mtu = kv["MTU"] || "1280"

	// The app treats a config as AmneziaWG only when ALL of these are present; a partial set
	// silently imports as plain WireGuard.
	const isAwg = AWG_REQUIRED.every(f => kv[f])
	if (isAwg){
		for (const f of [...AWG_REQUIRED, ...AWG_OPTIONAL]){
			if (kv[f]) lastConfig[f] = kv[f]
		}
	}
	const proto = isAwg ? "awg" : "wireguard"
	const containerName = isAwg ? "amnezia-awg" : "amnezia-wireguard"
	const protoConfig = {
		last_config: JSON.stringify(lastConfig, null, 4),
		isThirdPartyConfig: true,
		port: port,
		transport_proto: "udp"
	}
	// The app reads S3/S4 presence (including explicit 0) as AmneziaWG protocol 2.0.
	if (isAwg && kv["S3"] !== undefined && kv["S4"] !== undefined){
		protoConfig.protocol_version = "2"
	}
	const config = {
		containers: [{ [proto]: protoConfig, container: containerName }],
		defaultContainer: containerName,
		description: name,
		hostName: host
	}
	// Carry resolvers explicitly: the app's own text importer only picks DNS up from a
	// two-resolver line, so a single-resolver DNS would otherwise be lost.
	const dns = (kv["DNS"] || "").match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) || []
	if (dns.length > 0) config.dns1 = dns[0]
	if (dns.length > 1) config.dns2 = dns[1]
	return config
}

// qCompress(): 4-byte big-endian uncompressed length + zlib stream.
const qCompress = async (bytes) => {
	const deflated = new Uint8Array(await new Response(
		new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))
	).arrayBuffer())
	const out = new Uint8Array(4 + deflated.length)
	new DataView(out.buffer).setUint32(0, bytes.length, false)
	out.set(deflated, 4)
	return out
}

const base64Url = (bytes) => {
	let bin = ""
	for (let i = 0; i < bytes.length; i += 0x8000){
		bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
	}
	return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}

const qrFrames = (payload) => {
	const count = Math.max(1, Math.ceil(payload.length / QR_CHUNK_SIZE))
	if (count > 255) throw new Error("configuration too large for the QR chunk protocol")
	const frames = []
	for (let i = 0; i < count; i++){
		const piece = payload.subarray(i * QR_CHUNK_SIZE, (i + 1) * QR_CHUNK_SIZE)
		const frame = new Uint8Array(8 + piece.length)
		const view = new DataView(frame.buffer)
		view.setInt16(0, QR_MAGIC, false)
		view.setUint8(2, count)
		view.setUint8(3, i)
		view.setUint32(4, piece.length, false)
		frame.set(piece, 8)
		frames.push(base64Url(frame))
	}
	return frames
}

export async function buildAmneziaVpnExport(confText, name){
	const importJson = buildImportJson(confText, name)
	const payload = await qCompress(new TextEncoder().encode(JSON.stringify(importJson, null, 4)))
	return {
		frames: qrFrames(payload),
		vpnUrl: "vpn://" + base64Url(payload)
	}
}
