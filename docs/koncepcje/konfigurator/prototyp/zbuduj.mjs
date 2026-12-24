// Buduje prototyp do ./dist: paczki (esbuild), strony HTML i modele glTF (surowy i meshopt).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { BoxGeometry, LatheGeometry, Vector2 } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { strona } from './szablon.mjs';

const dist = new URL('./dist/', import.meta.url).pathname;
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
process.chdir(new URL('.', import.meta.url).pathname);

await build({
  entryPoints: ['app-2d.mjs', 'app-3d.mjs'],
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  outdir: dist,
});
for (const w of ['2d', '3d']) await writeFile(`${dist}${w}.html`, strona(w));

// gestosc 1 = model demo, 4 = zastępczo „ciężki model od klienta”.
function czesci(g) {
  const noga = [];
  const n = 24 * g;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    noga.push(
      new Vector2(
        0.022 + 0.012 * t + 0.0015 * Math.sin(t * 40) * (g > 1 ? 1 : 0),
        -0.36 + 0.72 * t,
      ),
    );
  }
  return {
    blat: new RoundedBoxGeometry(1.8, 0.03, 0.8, 8 * g, 0.012),
    noga: mergeVertices(
      new LatheGeometry([new Vector2(0.0001, -0.36), ...noga, new Vector2(0.0001, 0.36)], 48 * g),
    ),
    belka: new BoxGeometry(1.6, 0.05, 0.03, 8 * g, 2 * g, 2 * g),
  };
}

async function model(plik, gestosc, kompresja) {
  const doc = new Document();
  const bufor = doc.createBuffer();
  const scena = doc.createScene();
  let trojkaty = 0;
  for (const [nazwa, zrodlo] of Object.entries(czesci(gestosc))) {
    const geo = zrodlo.index ? zrodlo : mergeVertices(zrodlo);
    const akcesor = (tablica, typ) =>
      doc.createAccessor().setType(typ).setArray(tablica).setBuffer(bufor);
    const prymityw = doc
      .createPrimitive()
      .setAttribute('POSITION', akcesor(new Float32Array(geo.attributes.position.array), 'VEC3'))
      .setAttribute('NORMAL', akcesor(new Float32Array(geo.attributes.normal.array), 'VEC3'))
      .setAttribute('TEXCOORD_0', akcesor(new Float32Array(geo.attributes.uv.array), 'VEC2'))
      .setIndices(akcesor(new Uint32Array(geo.index.array), 'SCALAR'));
    trojkaty += (geo.index.count / 3) * (nazwa === 'noga' ? 4 : 1);
    scena.addChild(doc.createNode(nazwa).setMesh(doc.createMesh(nazwa).addPrimitive(prymityw)));
  }
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  if (kompresja) await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const bajty = await io.writeBinary(doc);
  await writeFile(`${dist}${plik}`, bajty);
  console.log(`${plik}: ${bajty.byteLength} B, trójkątów na scenie ${trojkaty}`);
}

await model('stol.glb', 1, true);
await model('stol-surowy.glb', 1, false);
await model('stol-ciezki.glb', 4, true);
await model('stol-ciezki-surowy.glb', 4, false);
