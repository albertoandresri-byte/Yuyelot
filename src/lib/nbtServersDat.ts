/**
 * Minimal spec-compliant uncompressed Minecraft Java Edition NBT encoder
 * for generating a valid `servers.dat` file with the server pre-added
 * to the player's Multiplayer server list.
 */

const textEncoder = new TextEncoder();

function pushUint16BE(buf: number[], value: number): void {
  buf.push((value >> 8) & 0xff, value & 0xff);
}

function pushInt32BE(buf: number[], value: number): void {
  buf.push(
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff
  );
}

function pushNbtStringPayload(buf: number[], text: string): void {
  const bytes = textEncoder.encode(text);
  pushUint16BE(buf, bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    buf.push(bytes[i]);
  }
}

function pushTagHeader(buf: number[], tagType: number, name: string): void {
  buf.push(tagType);
  pushNbtStringPayload(buf, name);
}

export function buildMinecraftServersDat(
  serverName: string,
  serverAddress: string
): Uint8Array {
  const bytes: number[] = [];

  // Root TAG_Compound("")
  pushTagHeader(bytes, 0x0a, '');

  // TAG_List("servers") of TAG_Compound (0x0a), length 1
  pushTagHeader(bytes, 0x09, 'servers');
  bytes.push(0x0a); // element type = TAG_Compound
  pushInt32BE(bytes, 1);

  // Server entry compound
  // TAG_Byte("acceptTextures") = 1
  pushTagHeader(bytes, 0x01, 'acceptTextures');
  bytes.push(0x01);

  // TAG_String("ip")
  pushTagHeader(bytes, 0x08, 'ip');
  pushNbtStringPayload(bytes, serverAddress);

  // TAG_String("name")
  pushTagHeader(bytes, 0x08, 'name');
  pushNbtStringPayload(bytes, serverName);

  // TAG_End for server entry compound
  bytes.push(0x00);

  // TAG_End for root compound
  bytes.push(0x00);

  return new Uint8Array(bytes);
}
