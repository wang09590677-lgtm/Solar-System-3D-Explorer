"""Build 7 high-detail procedural PBR GLB spacecraft models:
bepicolombo, solar_orbiter, chandrayaan, change5, change4, tianwen1, vega1.
Run: Python38 tools/build_probe_glbs.py
"""
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pbr_glb import (Mesh, T, RX, RY, RZ, S, mat4, add_solar_wing, add_dish_assembly,
                     add_thruster_cluster, add_rcs_pod, add_mli_box)

R = r'D:\自研游戏\太阳系'
OUT = os.path.join(R, 'models', 'probes')


def add_disc_base(mesh, radius, mat='lunar', thickness=0.26, rim_mat='regolith_rim'):
    """Museum presentation disc with textured top & beveled dark rim."""
    mesh.cylinder(mat, radius, radius, thickness, pos=(0, -thickness / 2, 0), seg=72, caps=True, cap_mat=mat, uv_u=6.0, uv_v=1.0)
    mesh.torus(rim_mat, radius, 0.065, pos=(0, -thickness * 0.35, 0), seg=72, seg_r=8)


def add_wheel(mesh, center, radius, width, spokes=8, mat_tire='dark', mat_hub='titanium', mat_spoke='steel', rot_y=0.0):
    """Spoked rover wheel with axis along local X."""
    M = mat4(center, (0, rot_y, 0))
    # outer tire ring (torus axis Y -> rotate RZ 90 to make axis X)
    mesh.torus(mat_tire, radius * 0.86, radius * 0.16, M=M @ RZ(math.pi / 2), seg=24, seg_r=8, scale=(1, 1, 1))
    # inner rim
    mesh.torus(mat_hub, radius * 0.80, radius * 0.05, M=M @ RZ(math.pi / 2), seg=24, seg_r=6)
    # hub
    mesh.cylinder(mat_hub, radius * 0.26, radius * 0.26, width * 0.95, M=M @ RZ(math.pi / 2), seg=16)
    # spokes
    for k in range(spokes):
        a = k * 2 * math.pi / spokes
        p1 = (M @ np.array([width * 0.25, radius * 0.20 * math.sin(a), radius * 0.20 * math.cos(a), 1]))[:3]
        p2 = (M @ np.array([width * 0.25, radius * 0.80 * math.sin(a), radius * 0.80 * math.cos(a), 1]))[:3]
        mesh.tube(mat_spoke, p1, p2, radius * 0.035, seg=5)
    # tread ribs
    for k in range(14):
        a = k * 2 * math.pi / 14
        p1 = (M @ np.array([-width * 0.42, radius * 1.0 * math.sin(a), radius * 1.0 * math.cos(a), 1]))[:3]
        p2 = (M @ np.array([width * 0.42, radius * 1.0 * math.sin(a), radius * 1.0 * math.cos(a), 1]))[:3]
        mesh.tube(mat_tire, p1, p2, radius * 0.05, seg=4)


def add_sensor_head(mesh, pos, mat='goldmetal', r=0.09, h=0.18):
    mesh.cylinder(mat, r, r * 0.85, h, pos=pos, seg=14)
    mesh.torus('titanium', r * 1.05, 0.014, pos=pos, seg=14, seg_r=5)


# ============================================================================
# 1. BEPICOLOMBO (ESA/JAXA Mercury mission: MTM + MPO + MIO stacked)
# ============================================================================
def build_bepicolombo():
    m = Mesh()
    # ---- MTM (Mercury Transfer Module, bottom) ----
    mtm_y = -2.0
    m.cylinder('gold', 1.24, 1.24, 1.32, pos=(0, mtm_y, 0), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='bus', uv_u=2.0, uv_v=0.8)
    for yy in (mtm_y - 0.66, mtm_y + 0.66):
        m.torus('titanium', 1.25, 0.045, pos=(0, yy, 0), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    # vertical corner rails
    for k in range(8):
        a = k * math.pi / 4 + math.pi / 8
        x, z = 1.22 * math.sin(a), 1.22 * math.cos(a)
        m.tube('titanium', (x, mtm_y - 0.66, z), (x, mtm_y + 0.66, z), 0.035, seg=6)
    # 4 x T6 ion thruster cluster on bottom (aft)
    add_thruster_cluster(m, (0, mtm_y - 0.66, 0), count=4, ring_r=0.56, bell_r=0.17, bell_h=0.42, center=True)
    # chemical thruster tanks peeking at bottom edges
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        m.sphere('silver', 0.22, pos=(0.85 * math.cos(a), mtm_y - 0.72, 0.85 * math.sin(a)), seg=14, rings=10)
    # MTM big solar wings (+-X)
    for sgn in (1, -1):
        m.box('titanium', (0.36, 0.42, 0.62), pos=(sgn * 1.42, mtm_y, 0))
        add_solar_wing(m, (sgn * 1.6, mtm_y, 0), direction=sgn, n_panels=5, panel_w=1.30, panel_h=2.05, gap=0.06,
                       cols=5, rows=8, thickness=0.05, yoke=0.42)
    # ---- MPO (Mercury Planetary Orbiter, middle) ----
    mpo_y = -0.52
    add_mli_box(m, (2.05, 1.5, 1.85), pos=(0, mpo_y, 0), foil='white', trim='titanium', trim_w=0.055, uv_scale=0.7)
    # north-facing radiator with louvers (front +Z)
    m.box('radiator', (1.72, 1.22, 0.07), pos=(0, mpo_y, 0.96), uv_scale=0.72)
    for (w, h, x, y) in ((1.86, 0.08, 0, 0.65), (1.86, 0.08, 0, -0.65), (0.08, 1.38, 0.89, 0), (0.08, 1.38, -0.89, 0)):
        m.box('louver_frame', (w, h, 0.09), pos=(x, mpo_y + y, 0.965))
    # gold MLI band at MPO bottom + white side equipment panels
    m.box('gold', (2.09, 0.22, 1.89), pos=(0, mpo_y - 0.62, 0), uv_scale=0.9)
    for sgn in (1, -1):
        m.box('bus', (0.05, 0.55, 1.1), pos=(sgn * 1.05, mpo_y + 0.22, -0.15), uv_scale=1.2)
        # star trackers (small hooded cones)
        for zz in (-0.45, 0.45):
            m.cylinder('dark', 0.11, 0.14, 0.16, pos=(sgn * 1.09, mpo_y + 0.62, zz), rot=(0, 0, sgn * 90), seg=14)
            m.cylinder('lens', 0.09, 0.09, 0.03, pos=(sgn * 1.175, mpo_y + 0.62, zz), rot=(0, 0, sgn * 90), seg=14)
    # science instrument apertures on MPO front lower & sides
    for (x, y, r) in ((-0.55, mpo_y - 0.42, 0.13), (-0.2, mpo_y - 0.42, 0.09), (0.42, mpo_y - 0.42, 0.11)):
        m.cylinder('dark', r, r, 0.10, pos=(x, y, 0.98), rot=(math.pi / 2, 0, 0), seg=16)
        m.cylinder('lens', r * 0.75, r * 0.75, 0.03, pos=(x, y, 1.035), rot=(math.pi / 2, 0, 0), seg=16)
    # MPO high-gain antenna dish (front-upper-right, tilted toward +Z)
    add_dish_assembly(m, 0.60, 0.21, pos=(0.52, 0.10, 0.72), rot=(48, -14, 0), feed_len=0.42, struts=4)
    m.tube('titanium', (0.5, -0.15, 0.6), (0.52, 0.02, 0.72), 0.05, seg=8)
    # MPO medium-gain horn antennas
    for sgn in (1, -1):
        m.cylinder('goldmetal', 0.09, 0.16, 0.24, pos=(sgn * 0.82, 0.35, 0.72), rot=(60, 0, sgn * 18), seg=14)
    # MPO magnetometer boom (long carbon boom extending +X-back-up)
    b0 = (1.0, mpo_y - 0.15, -0.5)
    b1 = (4.7, mpo_y + 1.15, -1.75)
    m.tube('carbon', b0, b1, 0.026, seg=8)
    for t in (0.35, 0.68, 1.0):
        p = tuple(b0[i] + (b1[i] - b0[i]) * t for i in range(3))
        add_sensor_head(m, p, 'goldmetal', 0.075, 0.15)
    m.box('titanium', (0.2, 0.2, 0.2), pos=b0)
    # ---- MIO / MMO (Mercury Magnetospheric Orbiter, top) ----
    mio_y = 0.98
    m.cylinder('gold', 0.84, 0.84, 1.28, pos=(0, mio_y, 0), seg=28, caps=True, cap_mat='silver', uv_u=2.0, uv_v=0.9)
    m.torus('titanium', 0.85, 0.045, pos=(0, mio_y - 0.62, 0), seg=28, seg_r=6)
    m.torus('silver', 0.85, 0.05, pos=(0, mio_y + 0.10, 0), seg=28, seg_r=6)
    # MIO sunshield / top cone
    m.cylinder('silver', 1.02, 0.42, 0.34, pos=(0, mio_y + 0.78, 0), seg=28, caps=True, cap_mat='gold')
    m.cylinder('gold_dark', 0.30, 0.16, 0.14, pos=(0, mio_y + 1.02, 0), seg=20)
    # MIO two symmetric magnetometer masts (+-X)
    for sgn in (1, -1):
        p0 = (sgn * 0.8, mio_y + 0.1, 0.0)
        p1 = (sgn * 3.55, mio_y + 0.42, 0.55)
        m.tube('carbon', p0, p1, 0.024, seg=8)
        add_sensor_head(m, p1, 'goldmetal', 0.085, 0.17)
        m.tube('titanium', (sgn * 0.8, mio_y - 0.2, 0.0), (sgn * 1.4, mio_y + 0.2, 0.15), 0.02, seg=6)
    # MIO 4 wire dipole antennas (thin steel tubes angled out/down)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        p0 = (0.82 * math.cos(a), mio_y - 0.35, 0.82 * math.sin(a))
        p1 = (2.15 * math.cos(a), mio_y - 0.95, 2.15 * math.sin(a))
        m.tube('steel', p0, p1, 0.014, seg=5)
        m.sphere('titanium', 0.04, pos=p0, seg=8, rings=6)
    # label plate on MPO side
    m.box('label', (0.5, 0.34, 0.02), pos=(-0.52, mpo_y + 0.25, 0.975))
    return m


# ============================================================================
# 2. SOLAR ORBITER (ESA/NASA)
# ============================================================================
def build_solar_orbiter():
    m = Mesh()
    # main bus wrapped in white MLI, with black thermal blankets on the flanks and gold on top
    add_mli_box(m, (2.25, 2.05, 2.2), pos=(0, 0, -0.1), foil='white', trim='titanium', trim_w=0.06, uv_scale=0.65)
    m.box('black_mli', (0.05, 1.70, 1.74), pos=(1.13, 0.0, -0.22), uv_scale=1.0)
    m.box('black_mli', (0.05, 1.70, 1.74), pos=(-1.13, 0.0, -0.22), uv_scale=1.0)
    m.box('gold', (1.60, 0.05, 1.46), pos=(0.0, 1.04, -0.28), uv_scale=0.9)
    m.box('radiator', (1.56, 0.05, 1.36), pos=(0.0, -1.04, -0.22), uv_scale=0.8)
    # thick heat shield on Sun-facing +Z: titanium frame, carbon face, black tile inner plate
    m.box('titanium', (2.62, 2.72, 0.10), pos=(0, 0, 1.00))
    m.box('tile_black', (2.46, 2.56, 0.06), pos=(0, 0, 1.06))
    m.box('carbon', (2.12, 2.22, 0.04), pos=(0, 0, 1.088))
    # instrument apertures (dark glassy windows inside bright bezels)
    apertures = [(-0.52, 0.48, 0.24), (0.48, 0.46, 0.17), (-0.50, -0.42, 0.14), (0.22, -0.55, 0.10), (0.60, -0.18, 0.075)]
    for (x, y, r) in apertures:
        m.cylinder('titanium', r * 1.22, r * 1.22, 0.030, pos=(x, y, 1.112), rot=(math.pi / 2, 0, 0), seg=28)
        m.cylinder('lens', r, r, 0.036, pos=(x, y, 1.120), rot=(math.pi / 2, 0, 0), seg=24)
    # rectangular SPICE slit window
    m.box('titanium', (0.44, 0.19, 0.03), pos=(-0.08, 0.80, 1.108))
    m.box('lens', (0.34, 0.11, 0.04), pos=(-0.08, 0.80, 1.118))
    # gold foil skirt behind shield
    m.box('gold', (2.3, 0.30, 2.26), pos=(0, -1.10, -0.1), uv_scale=0.8)
    # ---- solar wings: inner narrow panel + outer wide panel, bat-wing droop ----
    for sgn in (1, -1):
        root = (sgn * 1.20, -0.15, -0.15)
        m.box('titanium', (0.40, 0.34, 0.50), pos=root)
        m.tube('goldmetal', (sgn * 1.08, -0.15, -0.15), (sgn * 1.36, -0.16, -0.15), 0.06, seg=10)
        # inner panel
        M_in = mat4((sgn * 1.82, -0.18, -0.15), (0, 0, -sgn * 5))
        m.panel(1.04, 1.32, 0.05, M=M_in, cols=5, rows=7)
        m.cylinder('goldmetal', 0.055, 0.055, 0.9, pos=(sgn * 2.40, -0.24, -0.15), rot=(90, 0, 0), seg=10)
        # outer larger panel, tilted down a bit more
        M_out = mat4((sgn * 3.52, -0.40, -0.15), (0, 0, -sgn * 10))
        m.panel(2.02, 1.92, 0.05, M=M_out, cols=8, rows=10)
        # wing root actuator box
        m.cylinder('goldmetal', 0.12, 0.12, 0.24, pos=(sgn * 1.16, -0.15, 0.20), rot=(90, 0, 0), seg=12)
    # high-gain antenna dish on rear (-Z) side on articulated mast
    add_dish_assembly(m, 0.72, 0.25, pos=(0.30, 0.86, -1.42), rot=(-52, 18, 0), feed_len=0.50, struts=4)
    m.tube('titanium', (0.28, 0.55, -1.0), (0.30, 0.80, -1.34), 0.055, seg=10)
    m.box('gold', (0.34, 0.26, 0.3), pos=(0.28, 0.55, -0.98))
    # medium-gain horn antennas on top corners
    for sgn in (1, -1):
        m.cylinder('goldmetal', 0.08, 0.15, 0.22, pos=(sgn * 0.72, 1.05, -0.55), rot=(-25, 0, sgn * 12), seg=14)
    # 4.4m magnetometer boom extending from shadow side (-X/-Z)
    b0 = (-0.82, 0.72, -0.85)
    b1 = (-4.35, 1.55, -2.05)
    m.tube('carbon', b0, b1, 0.028, seg=8)
    for t in (0.3, 0.62, 1.0):
        p = tuple(b0[i] + (b1[i] - b0[i]) * t for i in range(3))
        add_sensor_head(m, p, 'goldmetal', 0.075, 0.16)
    m.box('titanium', (0.22, 0.22, 0.22), pos=b0)
    # RPWS electric field wire antennas (4 thin radial whips)
    for (dx, dy, dz) in ((1.8, -0.9, -0.9), (-1.8, -0.9, 0.9), (1.5, 1.4, -1.1), (-1.6, -0.5, -1.3)):
        m.tube('steel', (dx * 0.55, dy * 0.4, dz * 0.4), (dx, dy, dz), 0.015, seg=5)
    # side instrument boxes + star trackers
    for sgn in (1, -1):
        m.box('gold', (0.22, 0.48, 0.62), pos=(sgn * 1.16, -0.52, -0.62), uv_scale=1.0)
        m.cylinder('dark', 0.10, 0.12, 0.15, pos=(sgn * 1.14, 0.70, -0.72), rot=(0, 0, sgn * 90), seg=14)
    m.box('label', (0.46, 0.30, 0.02), pos=(0.58, 0.55, 1.155))
    return m


# ============================================================================
# 3. CHANDRAYAAN-3 (Vikram lander + Pragyan rover on lunar regolith disc)
# ============================================================================
def build_chandrayaan():
    m = Mesh()
    add_disc_base(m, 4.4, 'lunar', 0.28)
    # ---------------- Vikram lander ----------------
    L = (-1.15, 0.0, 0.15)
    body_y = 1.55
    m.cylinder('gold', 1.04, 1.04, 1.22, pos=(L[0], body_y, L[2]), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='bus', uv_u=2.0, uv_v=0.8)
    for yy in (body_y - 0.61, body_y + 0.61):
        m.torus('titanium', 1.06, 0.045, pos=(L[0], yy, L[2]), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    # silver side equipment panels on 4 faces
    for (dx, dz, ry) in ((0, 1, 0), (0, -1, math.pi), (1, 0, math.pi / 2), (-1, 0, -math.pi / 2)):
        m.box('silver', (0.86, 0.72, 0.07), pos=(L[0] + dx * 0.98, body_y + 0.05, L[2] + dz * 0.98), rot=(0, ry, 0), uv_scale=1.2)
    # top deck + payload boxes
    m.box('bus', (1.45, 0.10, 1.45), pos=(L[0], body_y + 0.68, L[2]))
    # top solar panel (square, horizontal)
    m.box('titanium', (2.34, 0.06, 2.34), pos=(L[0], body_y + 0.80, L[2]))
    m.panel(2.22, 2.22, 0.05, pos=(L[0], body_y + 0.85, L[2]), cols=8, rows=8)
    # payloads on top: ILSA, LRA, ChaSTE, RAMBHA-LP
    m.box('silver', (0.34, 0.16, 0.30), pos=(L[0] - 0.52, body_y + 0.92, L[2] - 0.55), uv_scale=2.0)
    m.cylinder('titanium', 0.11, 0.11, 0.07, pos=(L[0] + 0.55, body_y + 0.92, L[2] - 0.55), seg=18)
    m.cylinder('gold_lens', 0.08, 0.08, 0.03, pos=(L[0] + 0.55, body_y + 0.96, L[2] - 0.55), seg=18)
    m.box('dark', (0.26, 0.20, 0.22), pos=(L[0] + 0.58, body_y + 0.92, L[2] + 0.55))
    # Langmuir probe boom on +Z/front-right
    m.tube('titanium', (L[0] + 0.55, body_y + 0.2, L[2] + 0.95), (L[0] + 1.05, body_y + 0.35, L[2] + 1.55), 0.03, seg=8)
    m.sphere('steel', 0.09, pos=(L[0] + 1.05, body_y + 0.35, L[2] + 1.55), seg=12, rings=8)
    # ChaSTE probe boom (-X side)
    m.tube('goldmetal', (L[0] - 0.95, body_y + 0.1, L[2] - 0.2), (L[0] - 1.65, body_y + 0.45, L[2] - 0.55), 0.035, seg=8)
    m.box('silver', (0.22, 0.16, 0.2), pos=(L[0] - 1.68, body_y + 0.48, L[2] - 0.58), uv_scale=2.0)
    # deployed side solar panel on -X side (vertical)
    m.box('titanium', (0.06, 1.72, 1.52), pos=(L[0] - 2.42, body_y + 0.18, L[2]))
    m.panel(1.62, 1.42, 0.05, pos=(L[0] - 2.46, body_y + 0.18, L[2]), rot=(0, 0, 90), cols=6, rows=7)
    m.tube('goldmetal', (L[0] - 1.02, body_y + 0.5, L[2]), (L[0] - 2.42, body_y + 0.75, L[2]), 0.045, seg=8)
    m.tube('goldmetal', (L[0] - 1.02, body_y - 0.35, L[2]), (L[0] - 2.42, body_y - 0.45, L[2]), 0.04, seg=8)
    # 4 landing legs
    for (sx, sz) in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
        hip = (L[0] + sx * 0.86, body_y - 0.35, L[2] + sz * 0.86)
        foot = (L[0] + sx * 2.08, 0.14, L[2] + sz * 2.08)
        knee = (L[0] + sx * 1.42, body_y - 0.72, L[2] + sz * 1.42)
        m.tube('titanium', hip, foot, 0.075, seg=10)
        m.tube('titanium', (L[0] + sx * 0.62, body_y - 0.05, L[2] + sz * 0.62), knee, 0.05, seg=8)
        m.tube('goldmetal', knee, foot, 0.045, seg=8)
        m.sphere('goldmetal', 0.12, pos=hip, seg=12, rings=8)
        m.sphere('goldmetal', 0.09, pos=knee, seg=10, rings=8)
        # footpad + crushable dome
        m.cylinder('titanium', 0.34, 0.38, 0.06, pos=(foot[0], 0.035, foot[2]), seg=20)
        m.sphere('silver', 0.30, pos=(foot[0], 0.07, foot[2]), scale=(1, 0.35, 1), seg=18, rings=10)
    # 4 main engines under the lander
    add_thruster_cluster(m, (L[0], body_y - 0.62, L[2]), count=4, ring_r=0.46, bell_r=0.21, bell_h=0.46, center=True)
    # 8 RCS thruster pods around upper rim
    for k in range(8):
        a = k * math.pi / 4 + math.pi / 8
        add_rcs_pod(m, (L[0] + 1.08 * math.cos(a), body_y + 0.38, L[2] + 1.08 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=1.0)
    # front cameras & flag on +Z silver panel
    for xo in (-0.26, 0.26):
        m.cylinder('dark', 0.10, 0.11, 0.14, pos=(L[0] + xo, body_y + 0.28, L[2] + 1.0), rot=(math.pi / 2, 0, 0), seg=14)
        m.cylinder('lens', 0.08, 0.08, 0.03, pos=(L[0] + xo, body_y + 0.28, L[2] + 1.08), rot=(math.pi / 2, 0, 0), seg=14)
    m.flag((L[0] - 0.02, body_y - 0.12, L[2] + 1.025), (0, 0, 0), (0.40, 0.27))
    # ---------------- ramps from lander to Pragyan rover ----------------
    for dz in (-0.28, 0.28):
        m.box('titanium', (1.15, 0.045, 0.16), pos=(L[0] + 1.62, 0.55, L[2] + dz + 0.42), rot=(0, 0, -38))
        m.box('goldmetal', (1.15, 0.02, 0.035), pos=(L[0] + 1.62, 0.58, L[2] + dz + 0.34), rot=(0, 0, -38))
    # ---------------- Pragyan rover ----------------
    Rpos = (1.78, 0.0, 1.18)
    ry = -0.42
    MR = mat4(Rpos, (0, ry * 180 / math.pi, 0))
    m.box('gold', (0.74, 0.36, 0.62), M=MR @ T(0, 0.56, 0), uv_scale=1.6)
    m.box('silver', (0.78, 0.06, 0.66), M=MR @ T(0, 0.77, 0))
    m.panel(0.84, 0.72, 0.045, M=MR @ T(0, 0.84, 0), cols=5, rows=4)
    # wheels 3 per side
    for sx in (-1, 1):
        for zi in (-0.25, 0.0, 0.25):
            wc = (MR @ np.array([sx * 0.46, 0.135, zi, 1]))[:3]
            add_wheel(m, wc, 0.135, 0.085, spokes=7, mat_tire='dark', mat_hub='goldmetal')
            p_hub = (MR @ np.array([sx * 0.33, 0.50, zi * 0.8, 1]))[:3]
            m.tube('titanium', p_hub, wc, 0.028, seg=6)
    # front cameras + antenna
    for sx in (-1, 1):
        cpos = (MR @ np.array([sx * 0.17, 0.64, 0.34, 1]))[:3]
        m.box('dark', (0.12, 0.10, 0.10), M=MR @ T(sx * 0.17, 0.64, 0.33))
        m.cylinder('lens', 0.036, 0.036, 0.03, M=MR @ T(sx * 0.17, 0.64, 0.39) @ RX(math.pi / 2), seg=12)
    m.cylinder('silver', 0.09, 0.09, 0.03, M=MR @ T(0.18, 0.88, -0.22), seg=16)
    m.tube('titanium', (MR @ np.array([0.18, 0.78, -0.22, 1]))[:3], (MR @ np.array([0.18, 0.88, -0.22, 1]))[:3], 0.018, seg=6)
    # small flag decal on rover side
    m.flag((MR @ np.array([0.0, 0.58, 0.318, 1]))[:3], (0, ry * 180 / math.pi, 0), (0.24, 0.16))
    return m


# ============================================================================
# 4. CHANG'E-5 (4-module stack top->bottom: Ascender, Lander, Returner, Orbiter)
# ============================================================================
def build_change5():
    m = Mesh()
    # ---------------- Orbiter (bottom) ----------------
    orb_y = -2.05
    m.cylinder('silver', 1.14, 1.14, 1.32, pos=(0, orb_y, 0), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='bus', uv_u=2.0, uv_v=0.8)
    for yy in (orb_y - 0.66, orb_y + 0.66):
        m.torus('titanium', 1.16, 0.045, pos=(0, yy, 0), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    # gold MLI panels on 4 orbiter sides
    for (dx, dz, ry) in ((0, 1, 0), (0, -1, math.pi), (1, 0, math.pi / 2), (-1, 0, -math.pi / 2)):
        m.box('gold', (0.9, 0.82, 0.06), pos=(dx * 1.07, orb_y + 0.05, dz * 1.07), rot=(0, ry, 0), uv_scale=1.1)
    # orbiter main engine + RCS
    add_thruster_cluster(m, (0, orb_y - 0.66, 0), count=1, bell_r=0.33, bell_h=0.56, center=True)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (1.14 * math.cos(a), orb_y + 0.38, 1.14 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0))
    # orbiter solar wings +-X (large)
    for sgn in (1, -1):
        m.box('titanium', (0.34, 0.36, 0.52), pos=(sgn * 1.26, orb_y, 0))
        add_solar_wing(m, (sgn * 1.44, orb_y, 0), direction=sgn, n_panels=4, panel_w=1.34, panel_h=1.72, gap=0.05,
                       cols=6, rows=8, thickness=0.045, yoke=0.40)
    # orbiter dish antenna on -Z/back pointing down-back
    add_dish_assembly(m, 0.46, 0.16, pos=(-0.45, orb_y - 0.42, -1.02), rot=(-118, 12, 0), feed_len=0.30, struts=4)
    # orbiter payloads / star trackers on +Z
    for xo in (-0.42, 0.42):
        m.cylinder('dark', 0.11, 0.13, 0.15, pos=(xo, orb_y + 0.34, 1.12), rot=(math.pi / 2, 0, 0), seg=14)
        m.cylinder('lens', 0.085, 0.085, 0.03, pos=(xo, orb_y + 0.34, 1.20), rot=(math.pi / 2, 0, 0), seg=14)
    m.box('label', (0.52, 0.34, 0.02), pos=(0, orb_y - 0.28, 1.115))
    # docking ring orbiter->returner
    m.torus('titanium', 0.80, 0.055, pos=(0, orb_y + 0.70, 0), seg=32, seg_r=6)

    # ---------------- Returner (reentry capsule) ----------------
    # heatshield (bottom ablative cone) + upper shell
    hs_prof = [(0.10, -1.02), (0.42, -0.96), (0.66, -0.86), (0.78, -0.74), (0.80, -0.68)]
    m.lathe('heatshield', hs_prof, pos=(0, 0, 0), seg=36, uv_scale=2.0)
    m.disc('heatshield', 0.0, 0.12, pos=(0, -1.02, 0), rot=(math.pi, 0, 0), seg=24)
    sh_prof = [(0.80, -0.68), (0.79, -0.58), (0.64, -0.42), (0.44, -0.30), (0.30, -0.25), (0.26, -0.23)]
    m.lathe('silver', sh_prof, pos=(0, 0, 0), seg=36, uv_scale=2.0)
    m.disc('silver', 0.0, 0.26, pos=(0, -0.23, 0), rot=(0, 0, 0), seg=24)
    m.torus('titanium', 0.80, 0.045, pos=(0, -0.68, 0), seg=36, seg_r=6)
    m.cylinder('gold', 0.15, 0.15, 0.06, pos=(0, -0.20, 0), seg=18)
    m.torus('titanium', 0.19, 0.025, pos=(0, -0.19, 0), seg=20, seg_r=5)
    # RCS on capsule
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (0.70 * math.cos(a), -0.50, 0.70 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=0.7)
    # docking ring returner->lander
    m.torus('titanium', 0.56, 0.045, pos=(0, -0.25, 0), seg=28, seg_r=6)

    # ---------------- Lander (octagonal gold) ----------------
    land_y = 0.48
    m.cylinder('gold', 1.06, 1.06, 1.02, pos=(0, land_y, 0), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='gold', uv_u=2.0, uv_v=0.8)
    for yy in (land_y - 0.51, land_y + 0.51):
        m.torus('titanium', 1.08, 0.045, pos=(0, yy, 0), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    # white/silver instrument panels
    for (dx, dz, ry) in ((0, 1, 0), (1, 0, math.pi / 2), (-1, 0, -math.pi / 2)):
        m.box('silver', (0.84, 0.62, 0.06), pos=(dx * 0.99, land_y + 0.08, dz * 0.99), rot=(0, ry, 0), uv_scale=1.2)
    # 4 landing legs (partially splayed to show structure)
    for (sx, sz) in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
        hip = (sx * 0.86, land_y + 0.30, sz * 0.86)
        knee = (sx * 1.32, land_y - 0.42, sz * 1.32)
        foot = (sx * 1.74, land_y - 0.78, sz * 1.74)
        m.tube('titanium', hip, foot, 0.07, seg=10)
        m.tube('goldmetal', (sx * 0.62, land_y - 0.10, sz * 0.62), knee, 0.045, seg=8)
        m.tube('goldmetal', knee, foot, 0.04, seg=8)
        m.sphere('goldmetal', 0.10, pos=hip, seg=12, rings=8)
        m.cylinder('titanium', 0.27, 0.30, 0.055, pos=(foot[0], foot[1] - 0.02, foot[2]), seg=18)
        m.sphere('silver', 0.24, pos=(foot[0], foot[1], foot[2]), scale=(1, 0.32, 1), seg=16, rings=8)
    # lander 2 deployable solar wings +-X
    for sgn in (1, -1):
        m.box('titanium', (0.26, 0.3, 0.42), pos=(sgn * 1.14, land_y + 0.18, 0))
        add_solar_wing(m, (sgn * 1.28, land_y + 0.18, 0), direction=sgn, n_panels=2, panel_w=0.92, panel_h=1.12, gap=0.05,
                       cols=5, rows=6, thickness=0.045, yoke=0.30, tilt=6)
    # attitude thrusters on lander rim
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (1.10 * math.cos(a), land_y - 0.30, 1.10 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=0.85)
    # cameras on front + flag
    for xo in (-0.24, 0.24):
        m.cylinder('dark', 0.09, 0.10, 0.12, pos=(xo, land_y + 0.22, 1.0), rot=(math.pi / 2, 0, 0), seg=14)
        m.cylinder('lens', 0.07, 0.07, 0.03, pos=(xo, land_y + 0.22, 1.07), rot=(math.pi / 2, 0, 0), seg=14)
    m.flag((0.0, land_y + 0.08, 1.035), (0, 0, 0), (0.40, 0.27))
    # drill / scoop arm on -Z side
    m.tube('titanium', (0.35, land_y - 0.25, -0.98), (0.55, land_y - 0.95, -1.38), 0.035, seg=8)
    m.cylinder('goldmetal', 0.06, 0.10, 0.28, pos=(0.56, land_y - 1.0, -1.42), rot=(35, 0, 0), seg=12)
    # docking ring lander->ascender
    m.torus('titanium', 0.62, 0.045, pos=(0, land_y + 0.54, 0), seg=28, seg_r=6)

    # ---------------- Ascender (top) ----------------
    asc_y = 1.66
    m.cylinder('gold', 0.64, 0.64, 0.74, pos=(0, asc_y, 0), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='silver', uv_u=2.0, uv_v=0.8)
    m.torus('titanium', 0.66, 0.04, pos=(0, asc_y - 0.37, 0), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    m.torus('titanium', 0.66, 0.04, pos=(0, asc_y + 0.37, 0), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    # 4 ascent attitude nozzles around rim (pointing up/out at 45 deg)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        px, pz = 0.56 * math.cos(a), 0.56 * math.sin(a)
        # nozzle axis: outward-up
        axis = (math.cos(a) * 0.7, 0.7, math.sin(a) * 0.7)
        base = np.array([px, asc_y + 0.36, pz, 1])
        tip = np.array([px + axis[0] * 0.28, asc_y + 0.36 + axis[1] * 0.28, pz + axis[2] * 0.28, 1])
        m.tube('nozzle', base[:3], tip[:3], 0.075, seg=12, r2=0.11)
        m.sphere('titanium', 0.07, pos=base[:3], seg=10, rings=8)
    # (the real Chang'e-5 ascender flies on batteries - no solar wings; just a small omni antenna)
    m.cylinder('goldmetal', 0.035, 0.035, 0.46, pos=(0.30, asc_y + 0.42, 0.0), seg=8)
    m.sphere('silver', 0.06, pos=(0.30, asc_y + 0.67, 0.0), seg=10, rings=6)
    # sample container + docking ring on top
    m.cylinder('goldmetal', 0.25, 0.22, 0.30, pos=(0, asc_y + 0.53, 0), seg=20)
    m.torus('steel', 0.25, 0.035, pos=(0, asc_y + 0.66, 0), seg=20, seg_r=6)
    m.cylinder('silver', 0.16, 0.10, 0.10, pos=(0, asc_y + 0.72, 0), seg=16)
    m.torus('titanium', 0.42, 0.035, pos=(0, asc_y + 0.38, 0), seg=24, seg_r=5)
    m.flag((0, asc_y + 0.08, 0.655), (0, 0, 0), (0.28, 0.19))
    return m


# ============================================================================
# 5. CHANG'E-4 (lander + Yutu-2 rover on lunar regolith disc)
# ============================================================================
def build_change4():
    m = Mesh()
    add_disc_base(m, 4.3, 'lunar', 0.28)
    # ---------------- Chang'e-4 lander ----------------
    L = (-1.22, 0.0, 0.05)
    body_y = 1.42
    m.cylinder('gold', 1.12, 1.12, 1.08, pos=(L[0], body_y, L[2]), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='gold', uv_u=2.0, uv_v=0.8)
    for yy in (body_y - 0.54, body_y + 0.54):
        m.torus('titanium', 1.14, 0.045, pos=(L[0], yy, L[2]), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    # top deck + instrument platform
    m.box('silver', (1.55, 0.12, 1.55), pos=(L[0], body_y + 0.60, L[2]))
    m.box('gold', (0.46, 0.22, 0.40), pos=(L[0] - 0.45, body_y + 0.78, L[2] - 0.42), uv_scale=1.6)
    m.box('white', (0.40, 0.20, 0.36), pos=(L[0] + 0.48, body_y + 0.76, L[2] - 0.42), uv_scale=2.0)
    m.box('dark', (0.30, 0.18, 0.26), pos=(L[0] + 0.48, body_y + 0.75, L[2] + 0.42))
    # low-frequency spectrometer 3 orthogonal antennas (LNT) on top
    m.tube('steel', (L[0] - 0.55, body_y + 0.66, L[2] - 0.55), (L[0] - 1.35, body_y + 0.72, L[2] - 1.35), 0.018, seg=5)
    m.tube('steel', (L[0] + 0.62, body_y + 0.66, L[2] - 0.55), (L[0] + 1.42, body_y + 0.72, L[2] - 1.35), 0.018, seg=5)
    m.tube('steel', (L[0] - 0.55, body_y + 0.66, L[2] + 0.60), (L[0] - 1.35, body_y + 0.72, L[2] + 1.40), 0.018, seg=5)
    # small relay dish on top
    add_dish_assembly(m, 0.30, 0.10, pos=(L[0] + 0.1, body_y + 0.72, L[2] + 0.15), rot=(15, 0, 0), feed_len=0.22, struts=3)
    # 4 landing legs
    for (sx, sz) in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
        hip = (L[0] + sx * 0.92, body_y - 0.32, L[2] + sz * 0.92)
        knee = (L[0] + sx * 1.48, body_y - 0.68, L[2] + sz * 1.48)
        foot = (L[0] + sx * 2.04, 0.15, L[2] + sz * 2.04)
        m.tube('titanium', hip, foot, 0.078, seg=10)
        m.tube('goldmetal', (L[0] + sx * 0.66, body_y - 0.02, L[2] + sz * 0.66), knee, 0.05, seg=8)
        m.tube('goldmetal', knee, foot, 0.045, seg=8)
        m.sphere('goldmetal', 0.12, pos=hip, seg=12, rings=8)
        m.sphere('goldmetal', 0.09, pos=knee, seg=10, rings=8)
        m.cylinder('titanium', 0.34, 0.38, 0.06, pos=(foot[0], 0.04, foot[2]), seg=20)
        m.sphere('silver', 0.30, pos=(foot[0], 0.075, foot[2]), scale=(1, 0.35, 1), seg=18, rings=10)
    # single 7500N variable-thrust main engine under center
    add_thruster_cluster(m, (L[0], body_y - 0.55, L[2]), count=1, bell_r=0.40, bell_h=0.55, center=True)
    # 2 deployable solar wings +-X
    for sgn in (1, -1):
        m.box('titanium', (0.28, 0.32, 0.46), pos=(L[0] + sgn * 1.20, body_y + 0.26, L[2]))
        add_solar_wing(m, (L[0] + sgn * 1.36, body_y + 0.28, L[2]), direction=sgn, n_panels=2, panel_w=1.12, panel_h=1.22, gap=0.05,
                       cols=6, rows=7, thickness=0.045, yoke=0.34, tilt=7)
    # RCS pods & cameras + flag
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (L[0] + 1.14 * math.cos(a), body_y + 0.30, L[2] + 1.14 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=0.85)
    for xo in (-0.25, 0.25):
        m.cylinder('dark', 0.095, 0.105, 0.13, pos=(L[0] + xo, body_y + 0.16, L[2] + 1.05), rot=(math.pi / 2, 0, 0), seg=14)
        m.cylinder('lens', 0.075, 0.075, 0.03, pos=(L[0] + xo, body_y + 0.16, L[2] + 1.13), rot=(math.pi / 2, 0, 0), seg=14)
    m.flag((L[0] - 0.02, body_y - 0.02, L[2] + 1.065), (0, 0, 0), (0.40, 0.27))
    # ramps to Yutu-2 (two tracks from lander +X edge down to ground)
    for dz in (-0.26, 0.26):
        m.box('titanium', (1.25, 0.045, 0.15), pos=(L[0] + 1.66, 0.60, L[2] + dz + 0.36), rot=(0, 0, -36))
        m.box('goldmetal', (1.25, 0.02, 0.035), pos=(L[0] + 1.66, 0.63, L[2] + dz + 0.28), rot=(0, 0, -36))

    # ---------------- Yutu-2 rover ----------------
    Rpos = (1.82, 0.0, 1.05)
    ryaw = -0.46
    MR = mat4(Rpos, (0, ryaw * 180 / math.pi, 0))
    # body: gold/silver box
    m.box('gold', (1.00, 0.48, 0.76), M=MR @ T(0, 0.70, 0), uv_scale=1.4)
    m.box('silver', (1.06, 0.07, 0.82), M=MR @ T(0, 0.96, 0))
    # top solar panel
    m.panel(1.12, 0.88, 0.05, M=MR @ T(0, 1.04, 0), cols=6, rows=5)
    # 6 spoked wheels + rocker suspension
    for sx in (-1, 1):
        for zi in (-0.33, 0.0, 0.33):
            wc = (MR @ np.array([sx * 0.60, 0.19, zi, 1]))[:3]
            add_wheel(m, wc, 0.19, 0.13, spokes=8, mat_tire='dark', mat_hub='goldmetal')
            p_hub = (MR @ np.array([sx * 0.45, 0.62, zi * 0.86, 1]))[:3]
            m.tube('titanium', p_hub, wc, 0.035, seg=7)
            # rocker cross brace
            if zi != 0:
                p2 = (MR @ np.array([sx * 0.45, 0.62, 0.0, 1]))[:3]
                m.tube('titanium', p_hub, p2, 0.028, seg=6)
    # camera mast with twin camera heads (Yutu face)
    mast_b = (MR @ np.array([0.0, 0.98, 0.30, 1]))[:3]
    mast_t = (MR @ np.array([0.0, 1.62, 0.36, 1]))[:3]
    m.tube('titanium', mast_b, mast_t, 0.042, seg=10)
    for sx in (-1, 1):
        cpos = (MR @ np.array([sx * 0.155, 1.70, 0.38, 1]))[:3]
        m.box('dark', (0.17, 0.15, 0.15), M=MR @ T(sx * 0.155, 1.70, 0.37))
        m.cylinder('lens', 0.058, 0.058, 0.04, M=MR @ T(sx * 0.155, 1.70, 0.455) @ RX(math.pi / 2), seg=16)
        m.cylinder('goldmetal', 0.066, 0.066, 0.025, M=MR @ T(sx * 0.155, 1.70, 0.47) @ RX(math.pi / 2), seg=16)
    m.box('titanium', (0.44, 0.06, 0.08), M=MR @ T(0, 1.70, 0.34))
    # navigation cameras low on front
    for sx in (-1, 1):
        m.box('dark', (0.10, 0.09, 0.10), M=MR @ T(sx * 0.34, 0.90, 0.40))
        m.cylinder('lens', 0.032, 0.032, 0.03, M=MR @ T(sx * 0.34, 0.90, 0.46) @ RX(math.pi / 2), seg=10)
    # parabolic dish antenna on rear top
    add_dish_assembly(m, 0.27, 0.09, pos=(MR @ np.array([-0.28, 1.10, -0.30, 1]))[:3], rot=(-42, 0, 0), feed_len=0.20, struts=3)
    m.tube('titanium', (MR @ np.array([-0.28, 1.00, -0.30, 1]))[:3], (MR @ np.array([-0.28, 1.08, -0.30, 1]))[:3], 0.03, seg=8)
    # LPR low-frequency antenna booms (2 thin rods extending outward-down from rear sides)
    for sx in (-1, 1):
        p0 = (MR @ np.array([sx * 0.45, 0.74, -0.34, 1]))[:3]
        p1 = (MR @ np.array([sx * 1.25, 0.42, -0.78, 1]))[:3]
        m.tube('steel', p0, p1, 0.018, seg=5)
        m.sphere('titanium', 0.045, pos=p0, seg=8, rings=6)
    # front payload (VNIS/ASAN) & small flag
    m.box('silver', (0.26, 0.18, 0.14), M=MR @ T(0.0, 0.80, 0.42), uv_scale=2.0)
    m.flag((MR @ np.array([0.0, 0.70, 0.388, 1]))[:3], (0, ryaw * 180 / math.pi, 0), (0.28, 0.19))
    return m


# ============================================================================
# 6. TIANWEN-1 (orbiter + entry capsule hovering above + Zhurong rover on Mars disc)
# ============================================================================
def build_tianwen1():
    m = Mesh()
    add_disc_base(m, 3.7, 'mars', 0.28)

    # ---------------- Entry capsule (lander + rover aeroshell), docked under the orbiter ----------------
    C = (-0.10, 0.0, -0.15)
    cy = 2.72
    # heatshield (bottom shallow cone, copper-brown ablative)
    m.lathe('heatshield', [(0.10, cy - 0.30), (0.55, cy - 0.22), (1.05, cy - 0.06), (1.36, cy + 0.04), (1.40, cy + 0.10)], pos=(C[0], 0, C[2]), seg=40, uv_scale=2.0)
    m.disc('heatshield', 0.0, 0.12, pos=(C[0], cy - 0.30, C[2]), rot=(math.pi, 0, 0), seg=24)
    # backshell (upper biconic cone, silver/white MLI with gold band)
    m.lathe('silver', [(1.40, cy + 0.10), (1.36, cy + 0.22), (1.02, cy + 0.62), (0.72, cy + 0.92), (0.64, cy + 1.0)], pos=(C[0], 0, C[2]), seg=40, uv_scale=2.0)
    m.torus('titanium', 1.40, 0.055, pos=(C[0], cy + 0.10, C[2]), seg=40, seg_r=6)
    m.cylinder('gold', 0.64, 0.56, 0.16, pos=(C[0], cy + 1.06, C[2]), seg=28, caps=True, cap_mat='gold')
    m.cylinder('titanium', 0.40, 0.36, 0.22, pos=(C[0], cy + 1.24, C[2]), seg=22)
    # small attitude thrusters on backshell
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (C[0] + 1.12 * math.cos(a), cy + 0.55, C[2] + 1.12 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=0.85)

    # ---------------- Orbiter above capsule ----------------
    O = (0.25, 5.05, 0.0)
    m.cylinder('silver', 1.04, 1.04, 1.05, pos=O, seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='bus', uv_u=2.0, uv_v=0.8)
    for yy in (O[1] - 0.52, O[1] + 0.52):
        m.torus('titanium', 1.06, 0.045, pos=(O[0], yy, O[2]), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    for (dx, dz, ry) in ((0, 1, 0), (0, -1, math.pi), (1, 0, math.pi / 2), (-1, 0, -math.pi / 2)):
        m.box('gold', (0.84, 0.68, 0.06), pos=(O[0] + dx * 0.98, O[1] + 0.02, O[2] + dz * 0.98), rot=(0, ry, 0), uv_scale=1.1)
    # propulsion adapter down to capsule
    m.cylinder('gold_dark', 0.66, 0.56, 0.62, pos=(O[0] - 0.35, 4.35, O[2] - 0.15), seg=22)
    m.torus('titanium', 0.68, 0.05, pos=(O[0] - 0.35, 4.66, O[2] - 0.15), seg=26, seg_r=6)
    # 2 long narrow solar wings +-X
    for sgn in (1, -1):
        m.box('titanium', (0.34, 0.36, 0.5), pos=(O[0] + sgn * 1.16, O[1], O[2]))
        add_solar_wing(m, (O[0] + sgn * 1.34, O[1], O[2]), direction=sgn, n_panels=5, panel_w=1.14, panel_h=1.6, gap=0.05,
                       cols=6, rows=8, thickness=0.045, yoke=0.38)
    # big iconic high-gain antenna dish (2.5m class) mounted front of orbiter
    add_dish_assembly(m, 0.96, 0.34, pos=(O[0], 4.78, 1.02), rot=(42, 0, 0), feed_len=0.70, struts=4)
    m.tube('titanium', (O[0], 4.72, 0.62), (O[0], 4.68, 0.94), 0.07, seg=10)
    m.box('gold', (0.44, 0.32, 0.36), pos=(O[0], 4.66, 0.72), uv_scale=1.2)
    # science payload platform on -X side with camera lenses
    m.box('bus', (0.34, 0.56, 0.82), pos=(O[0] - 1.12, O[1] - 0.12, O[2] + 0.1), uv_scale=1.2)
    for zz in (-0.22, 0.18):
        m.cylinder('dark', 0.11, 0.12, 0.14, pos=(O[0] - 1.32, O[1] - 0.10, O[2] + 0.1 + zz), rot=(0, 0, -90), seg=14)
        m.cylinder('lens', 0.085, 0.085, 0.03, pos=(O[0] - 1.40, O[1] - 0.10, O[2] + 0.1 + zz), rot=(0, 0, -90), seg=14)
    # subsurface radar / magnetometer thin booms on -Z
    for (dx, dy) in ((0.5, -0.8), (-0.4, -0.9)):
        m.tube('steel', (O[0] + dx * 0.8, O[1] - 0.2, O[2] - 0.85), (O[0] + dx * 2.4, O[1] + dy, O[2] - 2.4), 0.02, seg=6)
    add_rcs_pod(m, (O[0], O[1] + 0.56, O[2] + 0.65), rot=(0, 0, 0), scale=0.85)
    m.flag((O[0] + 0.62, O[1] + 0.34, O[2] + 1.06), (0, 0, 0), (0.34, 0.23))

    # ---------------- Zhurong rover on Mars regolith ----------------
    Rpos = (1.72, 0.0, 1.42)
    ryaw = -0.40
    MR = mat4(Rpos, (0, ryaw * 180 / math.pi, 0))
    # body
    m.box('gold', (1.42, 0.56, 0.98), M=MR @ T(0, 0.86, 0), uv_scale=1.1)
    m.box('silver', (1.50, 0.08, 1.04), M=MR @ T(0, 1.16, 0))
    # 4 butterfly solar panels on roof (2 per side, outer edges raised)
    for sx in (-1, 1):
        for zi in (-1, 1):
            M_p = MR @ T(sx * 0.50, 1.32, zi * 0.44) @ RZ(math.radians(-sx * 13)) @ RX(math.radians(-zi * 5))
            m.panel(0.78, 0.70, 0.05, M=M_p, cols=4, rows=4)
        # wing root hinge bar
        m.tube('goldmetal', (MR @ np.array([sx * 0.22, 1.22, -0.72, 1]))[:3], (MR @ np.array([sx * 0.22, 1.22, 0.72, 1]))[:3], 0.035, seg=8)
    # 6 wheels + rocker-bogie suspension
    for sx in (-1, 1):
        for zi in (-0.42, 0.0, 0.42):
            wc = (MR @ np.array([sx * 0.82, 0.235, zi, 1]))[:3]
            add_wheel(m, wc, 0.235, 0.17, spokes=9, mat_tire='dark', mat_hub='goldmetal')
            p_hub = (MR @ np.array([sx * 0.62, 0.78, zi * 0.86, 1]))[:3]
            m.tube('titanium', p_hub, wc, 0.042, seg=8)
            if zi != 0:
                p2 = (MR @ np.array([sx * 0.62, 0.78, 0.0, 1]))[:3]
                m.tube('titanium', p_hub, p2, 0.032, seg=7)
    # tall mast with twin camera head + navigation cameras
    mast_b = (MR @ np.array([0.0, 1.16, 0.36, 1]))[:3]
    mast_t = (MR @ np.array([0.0, 1.92, 0.44, 1]))[:3]
    m.tube('titanium', mast_b, mast_t, 0.048, seg=10)
    for sx in (-1, 1):
        m.box('dark', (0.20, 0.17, 0.17), M=MR @ T(sx * 0.185, 2.0, 0.45))
        m.cylinder('lens', 0.065, 0.065, 0.04, M=MR @ T(sx * 0.185, 2.0, 0.545) @ RX(math.pi / 2), seg=16)
        m.cylinder('goldmetal', 0.075, 0.075, 0.025, M=MR @ T(sx * 0.185, 2.0, 0.565) @ RX(math.pi / 2), seg=16)
    m.box('titanium', (0.52, 0.07, 0.09), M=MR @ T(0, 2.0, 0.40))
    for sx in (-1, 1):
        m.box('dark', (0.12, 0.10, 0.11), M=MR @ T(sx * 0.44, 1.08, 0.50))
        m.cylinder('lens', 0.036, 0.036, 0.03, M=MR @ T(sx * 0.44, 1.08, 0.565) @ RX(math.pi / 2), seg=10)
    # rear high-gain dish + magnetic field detector boom + Mars surface composition detector on front
    add_dish_assembly(m, 0.27, 0.09, pos=(MR @ np.array([-0.34, 1.28, -0.40, 1]))[:3], rot=(-46, 0, 0), feed_len=0.20, struts=3)
    m.tube('titanium', (MR @ np.array([-0.34, 1.18, -0.40, 1]))[:3], (MR @ np.array([-0.34, 1.26, -0.40, 1]))[:3], 0.03, seg=8)
    m.tube('steel', (MR @ np.array([0.42, 1.14, -0.50, 1]))[:3], (MR @ np.array([0.86, 1.52, -1.05, 1]))[:3], 0.022, seg=6)
    m.box('goldmetal', (0.14, 0.12, 0.14), M=MR @ T(0.86, 1.54, -1.06))
    m.box('silver', (0.34, 0.20, 0.16), M=MR @ T(-0.25, 0.92, 0.52), uv_scale=2.0)
    m.flag((MR @ np.array([0.0, 0.84, 0.497, 1]))[:3], (0, ryaw * 180 / math.pi, 0), (0.30, 0.20))
    return m


# ============================================================================
# 7. VEGA 1 (Soviet/French Venus-Halley mission: cruise bus + descent lander capsule)
# ============================================================================
def build_vega1():
    m = Mesh()
    # dark museum disc
    m.cylinder('regolith_rim', 4.2, 4.2, 0.26, pos=(0, -0.13, 0), seg=72, caps=True, cap_mat='regolith_rim')
    m.torus('titanium', 4.2, 0.06, pos=(0, -0.08, 0), seg=72, seg_r=8)

    # ---------------- Vega-1 cruise bus (hovering above disc, center-left) ----------------
    B = (-0.85, 3.55, 0.0)
    # main cylindrical bus wrapped in silver MLI
    m.cylinder('silver', 0.96, 0.96, 1.62, pos=B, seg=30, caps=True, cap_mat='bus', uv_u=2.2, uv_v=0.9)
    m.torus('titanium', 0.97, 0.05, pos=(B[0], B[1] - 0.80, B[2]), seg=30, seg_r=6)
    m.torus('titanium', 0.97, 0.05, pos=(B[0], B[1] + 0.80, B[2]), seg=30, seg_r=6)
    # gold band & white equipment skirt below
    m.cylinder('gold', 0.98, 0.98, 0.22, pos=(B[0], B[1] + 0.28, B[2]), seg=30, caps=False, uv_u=2.2, uv_v=0.4)
    m.cylinder('white', 0.62, 1.0, 0.62, pos=(B[0], B[1] - 1.08, B[2]), seg=30, caps=True, cap_mat='dark', uv_u=2.0, uv_v=0.6)
    add_thruster_cluster(m, (B[0], B[1] - 1.38, B[2]), count=1, bell_r=0.28, bell_h=0.42, center=True)
    # 2 large solar wings +-X
    for sgn in (1, -1):
        m.box('titanium', (0.34, 0.38, 0.55), pos=(B[0] + sgn * 1.08, B[1] + 0.05, B[2]))
        add_solar_wing(m, (B[0] + sgn * 1.26, B[1] + 0.05, B[2]), direction=sgn, n_panels=4, panel_w=1.22, panel_h=1.62, gap=0.05,
                       cols=6, rows=8, thickness=0.045, yoke=0.36)
    # large parabolic HGA dish on top, facing up-front
    add_dish_assembly(m, 0.94, 0.33, pos=(B[0], B[1] + 0.86, 0.18), rot=(26, 0, 0), feed_len=0.68, struts=4)
    m.cylinder('titanium', 0.20, 0.24, 0.24, pos=(B[0], B[1] + 0.84, 0.16), seg=16)
    # secondary helical / horn antennas on booms
    for (sx, sz) in ((0.78, -0.55), (-0.78, -0.55)):
        p0 = (B[0] + sx, B[1] + 0.35, B[2] + sz)
        p1 = (B[0] + sx * 1.25, B[1] + 0.95, B[2] + sz * 1.25)
        m.tube('titanium', p0, p1, 0.035, seg=8)
        m.cylinder('goldmetal', 0.13, 0.07, 0.30, pos=p1, rot=(-25, 0, 0), seg=16)
        m.torus('steel', 0.13, 0.022, pos=(p1[0], p1[1] + 0.08, p1[2]), seg=18, seg_r=5)
    # TV camera / telephotometer platform on front (+Z)
    m.box('white', (0.74, 0.46, 0.44), pos=(B[0] - 0.05, B[1] - 0.30, B[2] + 1.05), uv_scale=1.4)
    m.box('gold', (0.78, 0.10, 0.48), pos=(B[0] - 0.05, B[1] - 0.04, B[2] + 1.05), uv_scale=1.4)
    for xo in (-0.22, 0.18):
        m.cylinder('dark', 0.13, 0.15, 0.20, pos=(B[0] - 0.05 + xo, B[1] - 0.32, B[2] + 1.30), rot=(math.pi / 2, 0, 0), seg=16)
        m.cylinder('lens', 0.10, 0.10, 0.03, pos=(B[0] - 0.05 + xo, B[1] - 0.32, B[2] + 1.405), rot=(math.pi / 2, 0, 0), seg=16)
    m.tube('titanium', (B[0] - 0.05, B[1] - 0.25, B[2] + 0.92), (B[0] - 0.05, B[1] - 0.25, B[2] + 1.02), 0.05, seg=8)
    # meteoroid / dust detector flat panels on booms (+-Z/-X)
    for (dx, dz, ry) in ((0.85, -0.15, 20), (-0.15, -1.05, 80)):
        p0 = (B[0] + dx * 0.85, B[1] + 0.15, B[2] + dz * 0.85)
        p1 = (B[0] + dx * 1.65, B[1] + 0.35, B[2] + dz * 1.65)
        m.tube('titanium', p0, p1, 0.03, seg=8)
        m.box('bus', (0.66, 0.05, 0.52), pos=p1, rot=(0, ry, 0), uv_scale=1.4)
        m.box('gold', (0.68, 0.02, 0.10), pos=(p1[0], p1[1] + 0.035, p1[2]), rot=(0, ry, 0), uv_scale=1.4)
    # long magnetometer boom
    b0 = (B[0] - 0.85, B[1] + 0.42, B[2] - 0.55)
    b1 = (B[0] - 3.35, B[1] + 1.42, B[2] - 1.55)
    m.tube('carbon', b0, b1, 0.028, seg=8)
    for t in (0.35, 0.68, 1.0):
        p = tuple(b0[i] + (b1[i] - b0[i]) * t for i in range(3))
        add_sensor_head(m, p, 'goldmetal', 0.075, 0.16)
    m.box('label', (0.46, 0.30, 0.02), pos=(B[0] + 0.28, B[1] - 0.05, B[2] + 0.965))
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (B[0] + 0.98 * math.cos(a), B[1] - 0.45, B[2] + 0.98 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=0.8)

    # ---------------- Vega descent lander capsule (on disc, right-front) ----------------
    C = (2.15, 0.0, 1.25)
    # lower ablative aeroshell cone (copper-brown heatshield)
    m.lathe('heatshield', [(0.14, 0.02), (0.52, 0.10), (0.86, 0.30), (1.02, 0.48), (1.06, 0.56)], pos=C, seg=40, uv_scale=2.0)
    m.disc('heatshield', 0.0, 0.16, pos=(C[0], 0.03, C[2]), rot=(math.pi, 0, 0), seg=20)
    # upper biconic backshell
    m.lathe('copper', [(1.06, 0.56), (1.02, 0.66), (0.82, 0.92), (0.62, 1.12), (0.50, 1.20)], pos=C, seg=40, uv_scale=2.0)
    m.torus('titanium', 1.06, 0.055, pos=(C[0], 0.56, C[2]), seg=40, seg_r=6)
    m.torus('goldmetal', 0.56, 0.04, pos=(C[0], 1.18, C[2]), seg=28, seg_r=6)
    # protruding spherical landing capsule top dome (gold/silver MLI)
    m.sphere('gold', 0.44, pos=(C[0], 1.22, C[2]), seg=28, rings=18, lat0=0.0, lat1=math.pi / 2)
    m.torus('titanium', 0.44, 0.035, pos=(C[0], 1.22, C[2]), seg=28, seg_r=6)
    m.cylinder('silver', 0.16, 0.12, 0.10, pos=(C[0], 1.68, C[2]), seg=16)
    # small parachute canister & antenna rods around capsule
    for k in range(3):
        a = k * 2 * math.pi / 3 + 0.5
        p0 = (C[0] + 0.86 * math.cos(a), 0.86, C[2] + 0.86 * math.sin(a))
        p1 = (C[0] + 1.25 * math.cos(a), 1.12, C[2] + 1.25 * math.sin(a))
        m.tube('steel', p0, p1, 0.018, seg=5)
        m.sphere('goldmetal', 0.05, pos=p0, seg=8, rings=6)
    # pressure sphere ring & torus instruments around waist
    for k in range(8):
        a = k * math.pi / 4
        m.cylinder('titanium', 0.05, 0.05, 0.10, pos=(C[0] + 0.99 * math.cos(a), 0.64, C[2] + 0.99 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), seg=10)
    return m


BUILDERS = {
    'bepicolombo': build_bepicolombo,
    'solar_orbiter': build_solar_orbiter,
    'chandrayaan': build_chandrayaan,
    'change5': build_change5,
    'change4': build_change4,
    'tianwen1': build_tianwen1,
    'vega1': build_vega1,
}

if __name__ == '__main__':
    targets = sys.argv[1:] or list(BUILDERS.keys())
    for name in targets:
        mesh = BUILDERS[name]()
        info = mesh.write_glb(os.path.join(OUT, f'{name}.glb'), name)
        print(f"{name:14s} -> {info['kb']:5d} KB, tris={info['tris']:6d}, materials={info['materials']}")
