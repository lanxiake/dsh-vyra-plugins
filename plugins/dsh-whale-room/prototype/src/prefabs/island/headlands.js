import * as THREE from 'three';

// 地平线以外的岛岸只用一份顶点色网格。固定种子使切场景后岩壁和树丛保持原位。
export function createHeadlands(waterY) {
  const group = new THREE.Group();
  group.name = 'island-headlands';
  group.position.y = waterY;
  let seed = 6311;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const vertices = [], colors = [];
  const tint = new THREE.Color();
  let elevation = 0;
  function triangle(a, b, c, color, shade) {
    vertices.push(...a, ...b, ...c);
    tint.setHex(color).multiplyScalar(shade);
    for (let i = 0; i < 3; i++) colors.push(tint.r, tint.g, tint.b);
  }
  // 同一圈的各层沿用相同岩脊，避免相邻剖面相交。
  function tiers(x, z, radius, depth, rings, count = 12, roughness = .17) {
    const rim = Array.from({length:count}, (_, i) => {
      const a = Math.PI * 2 * i / count;
      const r = 1 + (rand() - .5) * roughness * 2;
      return [Math.cos(a)*r*radius, Math.sin(a)*r*depth, 1 + (rand()-.5)*elevation];
    });
    let last;
    for (const [height, scale, color, offset = 0] of rings) {
      const ring = rim.map(([u,v,k]) => [x + u*scale + offset, height > .2 && scale ? height*k : height, z + v*scale]);
      if (last) for (let i = 0; i < count; i++) {
        const j = (i+1)%count;
        const k = .94 + rand()*.1;
        triangle(last[i], ring[i], last[j], color, k);
        if (scale) triangle(last[j], ring[i], ring[j], color, k);
      }
      last = ring;
    }
  }
  function cape(x,z,r,h,far=false) {
    elevation = far ? .45 : .25;
    if (far) {
      tiers(x,z,r,r*.5,[[-1,1.18],[h*.25,.94,0xa5c6cf],[h*.55,.7,0xa2c4ce,r*.08],
        [h*.79,.36,0xabc9d1,r*.22],[h,0,0xbad3db,r*.28]],29,.24);
      elevation = 0;
      return;
    }
    const rock = 0x88a8b6;
    const leaves = 0x76a497;
    tiers(x,z,r,r*.58,[
      [-1,1.08],[.09,1.02,0xbce4df],[.16,.98,0xd7eeee],
      [h*.27,.9,rock],[h*.74,.68,rock,r*.11],
      [h*.79,.69,leaves,r*.11],[h*.95,.48,leaves,r*.11],[h*1.05,0,leaves],
    ],17,.22);
    elevation = 0;
    for (let i = 0; i < r*1.8; i++) {
      const s = (.3 + rand()*.7)*Math.min(1.7,r*.17);
      const px = x + (rand()-.4)*r*.92;
      const pz = z + (rand()-.5)*r*.29;
      tiers(px,pz,s,s,[[h*.65,1],[h+s*.18,.93,leaves],[h+s*.69,.55,leaves],[h+s*.92,0,leaves]],6);
    }
  }
  for (const args of [[-66,-98,26,10],[-43,-103,19,7],[-24,-110,13,4],[-9,-106,7,2],
    [37,-119,13,3],[55,-116,20,7],[74,-113,21,12],[98,-107,20,8]]) cape(...args,true);
  const ridgeCount = vertices.length / 3;
  for (const args of [[-34,-43,9,4],[-24,-47,7,2.4],[-15,-45,3,1.1],
    [39,-55,4,1.5],[49,-56,10,4],[60,-58,6,2],[76,-51,4,1.4]]) cape(...args);
  const x = -33, z = -43;
  const red = 0xcb6049, stone = 0xfff4d8, slate = 0x425565;
  tiers(x,z,1,1,[[3.9,1.32],[4.7,1.26,slate],[4.8,1.04,stone],[6.4,.91,stone],
    [7.56,.81,red],[9,.72,stone],[9.17,1.04,slate],[9.35,1.04,slate],
    [9.4,.63,slate],[10.52,.63,stone],[10.58,.91,red],[11.47,.1,red],[11.95,0,slate]],16,0);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  geometry.addGroup(0,ridgeCount,0);
  geometry.addGroup(ridgeCount,vertices.length/3-ridgeCount,1);
  const mist = new THREE.MeshLambertMaterial({vertexColors:true});
  const near = new THREE.MeshLambertMaterial({vertexColors:true});
  const shore = new THREE.Mesh(geometry, [mist,near]);
  group.add(shore);
  const light = new THREE.Mesh(new THREE.CylinderGeometry(.66,.66,.94,12),
    new THREE.MeshBasicMaterial({color:0xffdd88}));
  light.position.set(x,9.96,z);
  group.add(light);
  for (const mesh of group.children) mesh.raycast = () => {};
  return {
    group,
    update(t, night) {
      mist.emissive.setHex(0x8daab6).multiplyScalar(.8*(1-night));
      near.emissive.setHex(0x5c7883).multiplyScalar(.45*(1-night));
      light.visible = night > .05;
      if (!light.visible) return;
      const pulse = Math.pow(.5 + .5 * Math.cos(t * .96), 16);
      light.material.color.setHex(0xffcf76).multiplyScalar(night * (.8 + pulse*5));
    },
  };
}
