// Podgląd 3D: model glTF (meshopt), rysowany tylko po zmianie (bez pętli animacji).
import {
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  MeshStandardMaterial,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { MATERIALY, NOGI, maBelke } from './model.mjs';

const NOMINALNE = { dlugosc: 1.8, szerokosc: 0.8 };

function sloje() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 90; i++) {
    const y = (i * 97) % 256;
    g.strokeStyle = `rgba(70,40,15,${0.06 + ((i * 13) % 17) / 100})`;
    g.lineWidth = 1 + (i % 3);
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(80, y + ((i * 7) % 9) - 4, 170, y - ((i * 5) % 9) + 4, 256, y);
    g.stroke();
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  return t;
}

export async function utworz3d(pojemnik, adresModelu) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let gltf;
  try {
    gltf = await loader.loadAsync(adresModelu);
  } catch (e) {
    renderer.dispose();
    throw e;
  }

  const scena = new Scene();
  const kamera = new PerspectiveCamera(32, 1, 0.1, 30);
  scena.add(new HemisphereLight(0xffffff, 0x64748b, 2.2));
  const slonce = new DirectionalLight(0xffffff, 1.6);
  slonce.position.set(2, 4, 3);
  scena.add(slonce);

  const matBlat = new MeshStandardMaterial({ roughness: 0.65 });
  const matNogi = new MeshStandardMaterial({ roughness: 0.4, metalness: 0.5 });
  const tekstura = sloje();
  const stol = new Group();
  scena.add(stol);
  // Kwantyzacja meshopt zapisuje skalę w węźle modelu, dlatego skalujemy grupę nad nim.
  const czesc = (nazwa, material) => {
    const zrodlo = gltf.scene.getObjectByName(nazwa);
    if (!zrodlo) throw new Error(`Brak części „${nazwa}” w modelu`);
    const kopia = zrodlo.clone();
    kopia.traverse((o) => {
      if (o.isMesh) o.material = material;
    });
    const grupa = new Group();
    grupa.add(kopia);
    stol.add(grupa);
    return grupa;
  };
  const blat = czesc('blat', matBlat);
  const nogi = [0, 1, 2, 3].map(() => czesc('noga', matNogi));
  const belka = czesc('belka', matNogi);

  const plotno = renderer.domElement;
  plotno.style.cssText = 'display:block;width:100%;height:100%;touch-action:pan-y;cursor:grab';
  plotno.setAttribute('role', 'img');
  pojemnik.appendChild(plotno);

  let obrot = 0.6;
  let zaplanowane = false;
  const rysuj = () => {
    if (zaplanowane) return;
    zaplanowane = true;
    requestAnimationFrame(() => {
      zaplanowane = false;
      const { clientWidth: w, clientHeight: h } = pojemnik;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      kamera.aspect = w / h;
      kamera.updateProjectionMatrix();
      const r = 4.3 / Math.min(1.15, kamera.aspect);
      kamera.position.set(Math.sin(obrot) * r, 1.9, Math.cos(obrot) * r);
      kamera.lookAt(0, 0.4, 0);
      renderer.render(scena, kamera);
      plotno.dataset.klatki = String(Number(plotno.dataset.klatki ?? 0) + 1);
    });
  };
  const obroc = (delta) => {
    obrot += delta;
    rysuj();
  };
  let ostatniX = null;
  plotno.addEventListener('pointerdown', (e) => {
    ostatniX = e.clientX;
    plotno.setPointerCapture(e.pointerId);
  });
  plotno.addEventListener('pointermove', (e) => {
    if (ostatniX === null) return;
    obroc((ostatniX - e.clientX) * 0.01);
    ostatniX = e.clientX;
  });
  for (const zdarzenie of ['pointerup', 'pointercancel']) {
    plotno.addEventListener(zdarzenie, () => (ostatniX = null));
  }
  new ResizeObserver(rysuj).observe(pojemnik);

  return {
    obroc,
    ustaw(k) {
      const m = MATERIALY[k.material];
      const L = k.dlugosc / 100;
      const W = k.szerokosc / 100;
      matBlat.color = new Color(m.wykonczenia[k.wykonczenie].kolor);
      const mapa = m.drewno ? tekstura : null;
      if (matBlat.map !== mapa) {
        matBlat.map = mapa;
        matBlat.needsUpdate = true;
      }
      matNogi.color = new Color(NOGI[k.nogi].kolor);
      blat.scale.set(L / NOMINALNE.dlugosc, 1, W / NOMINALNE.szerokosc);
      blat.position.y = 0.735;
      nogi.forEach((n, i) =>
        n.position.set((i % 2 ? 1 : -1) * (L / 2 - 0.08), 0.36, (i < 2 ? 1 : -1) * (W / 2 - 0.08)),
      );
      belka.visible = maBelke(k);
      belka.scale.x = (L - 0.16) / 1.6;
      belka.position.y = 0.67;
      plotno.setAttribute(
        'aria-label',
        `Model 3D: stół ${k.dlugosc} na ${k.szerokosc} cm, blat ${m.nazwa}, nogi ${NOGI[k.nogi].nazwa}`,
      );
      rysuj();
    },
  };
}
