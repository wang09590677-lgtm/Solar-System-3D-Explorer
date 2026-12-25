# -*- coding: utf-8 -*-
"""Rebuild surface-lander GLBs so they stand directly on the planet/moon surface.

- change4   : Chang'e-4 lander + Yutu-2 rover (high detail, no disc base, bottoms at y=0)
- change5   : Chang'e-5 lunar lander module only (legs/wheels at y=0, no orbiter stack/disc)
- tianwen1  : Tianwen-1 landing platform + Zhurong rover side-by-side on ground (no disc/capsule/orbiter)
- chandrayaan: original Vikram + Pragyan builder, with disc base suppressed
"""
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ROOT = os.path.abspath(os.path.join(HERE, '..'))
OUT = os.path.join(ROOT, 'models', 'probes')

from pbr_glb import (Mesh, T, RX, RY, RZ, S, mat4, add_solar_wing, add_dish_assembly,
                     add_thruster_cluster, add_rcs_pod)
import build_probe_glbs as base


def build_change4():
    m = Mesh()
    # ---------------- Chang'e-4 lander (bottoms at y=0) ----------------
    L = (-1.15, 0.0, -0.15)
    body_y = 1.32
    R_oct = 0.90
    m.cylinder('gold', R_oct, R_oct, 0.98, pos=(L[0], body_y, L[2]), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='gold', uv_u=2.0, uv_v=0.8)
    for yy in (body_y - 0.49, body_y + 0.49):
        m.torus('titanium', R_oct * 1.01, 0.04, pos=(L[0], yy, L[2]), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    # 8 vertical structural corner struts
    for k in range(8):
        a = k * math.pi / 4 + math.pi / 8
        m.tube('titanium', (L[0] + (R_oct + 0.01) * math.cos(a), body_y - 0.49, L[2] + (R_oct + 0.01) * math.sin(a)),
               (L[0] + (R_oct + 0.01) * math.cos(a), body_y + 0.49, L[2] + (R_oct + 0.01) * math.sin(a)), 0.028, seg=6)
    # white radiator panels on 3 faces (+ louvers)
    for (dx, dz, ry) in ((0, 1, 0), (1, 0, math.pi / 2), (-1, 0, -math.pi / 2)):
        m.box('white', (0.68, 0.58, 0.035), pos=(L[0] + dx * 0.94, body_y - 0.05, L[2] + dz * 0.94), rot=(0, ry, 0), uv_scale=2.0)
        for k in range(5):
            yy = body_y - 0.25 + k * 0.10
            m.box('silver', (0.62, 0.02, 0.02), pos=(L[0] + dx * 0.965, yy, L[2] + dz * 0.965), rot=(0, ry, 0))
    # top deck & avionics boxes
    m.box('silver', (1.30, 0.08, 1.30), pos=(L[0], body_y + 0.53, L[2]))
    m.box('gold', (0.40, 0.24, 0.36), pos=(L[0] - 0.34, body_y + 0.69, L[2] - 0.34), uv_scale=1.6)
    m.box('white', (0.34, 0.22, 0.30), pos=(L[0] + 0.36, body_y + 0.68, L[2] - 0.34), uv_scale=2.0)
    # star trackers (black cylinders with gold collars)
    for sx in (-0.42, 0.42):
        m.cylinder('dark', 0.065, 0.065, 0.15, pos=(L[0] + sx, body_y + 0.64, L[2] + 0.30), rot=(25, 0, 0), seg=14)
        m.cylinder('goldmetal', 0.07, 0.07, 0.03, pos=(L[0] + sx, body_y + 0.57, L[2] + 0.26), seg=14)
    # Low Frequency Radio Spectrometer (LFS) 3 long orthogonal whip antennas
    for (dx, dz) in ((-1, -1), (1, -1), (0, 1)):
        p0 = (L[0] + dx * 0.42, body_y + 0.60, L[2] + dz * 0.42)
        p1 = (L[0] + dx * 1.95, body_y + 0.78, L[2] + dz * 1.95)
        m.tube('steel', p0, p1, 0.014, seg=6)
        m.cylinder('titanium', 0.035, 0.035, 0.10, pos=p0, seg=10)
    # Lunar ultraviolet telescope (LUT) small cylinder on deck
    m.cylinder('white', 0.11, 0.12, 0.24, pos=(L[0] - 0.05, body_y + 0.70, L[2] - 0.15), seg=20)
    m.cylinder('lens', 0.09, 0.09, 0.02, pos=(L[0] - 0.05, body_y + 0.83, L[2] - 0.15), seg=20)
    # relay / directional antenna dish on top (tilted toward sky)
    m.tube('titanium', (L[0] + 0.10, body_y + 0.56, L[2] + 0.05), (L[0] + 0.10, body_y + 0.78, L[2] + 0.05), 0.035, seg=8)
    add_dish_assembly(m, 0.26, 0.09, pos=(L[0] + 0.10, body_y + 0.80, L[2] + 0.05), rot=(-22, 0, 25), feed_len=0.20, struts=3)
    # 4 landing legs -> footpads touching y=0
    for (sx, sz) in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
        hip = (L[0] + sx * 0.74, body_y - 0.30, L[2] + sz * 0.74)
        knee = (L[0] + sx * 1.20, body_y - 0.58, L[2] + sz * 1.20)
        foot = (L[0] + sx * 1.68, 0.12, L[2] + sz * 1.68)
        m.tube('titanium', hip, foot, 0.066, seg=12)
        m.tube('goldmetal', (L[0] + sx * 0.55, body_y - 0.02, L[2] + sz * 0.55), knee, 0.044, seg=10)
        m.tube('goldmetal', knee, foot, 0.038, seg=10)
        m.tube('titanium', (L[0] + sx * 0.55, body_y - 0.44, L[2] + sz * 0.55), (L[0] + sx * 1.45, 0.30, L[2] + sz * 1.45), 0.024, seg=8)
        m.sphere('goldmetal', 0.10, pos=hip, seg=12, rings=8)
        m.sphere('goldmetal', 0.08, pos=knee, seg=12, rings=8)
        # crushable cartridge + footpad disc (bottom exactly at y=0)
        m.cylinder('titanium', 0.27, 0.31, 0.055, pos=(foot[0], 0.0275, foot[2]), seg=24)
        m.torus('silver', 0.30, 0.018, pos=(foot[0], 0.045, foot[2]), seg=24, seg_r=6)
        m.sphere('silver', 0.25, pos=(foot[0], 0.065, foot[2]), scale=(1, 0.30, 1), seg=20, rings=10)
        # surface contact sensor probe
        m.tube('dark', (foot[0] + sx * 0.16, 0.03, foot[2]), (foot[0] + sx * 0.28, -0.0, foot[2] + sz * 0.06), 0.008, seg=5)
    # 7500N variable thrust main engine (bell bottom well above pads)
    add_thruster_cluster(m, (L[0], body_y - 0.50, L[2]), count=1, bell_r=0.32, bell_h=0.44, center=True)
    for (dx, dz) in ((0.18, 0.18), (-0.18, 0.18), (0.18, -0.18), (-0.18, -0.18)):
        m.tube('goldmetal', (L[0] + dx, body_y - 0.45, L[2] + dz), (L[0] + dx * 1.4, body_y - 0.62, L[2] + dz * 1.4), 0.018, seg=6)
    # 2 deployable solar wings +-X
    for sgn in (1, -1):
        m.box('titanium', (0.24, 0.28, 0.40), pos=(L[0] + sgn * 1.04, body_y + 0.22, L[2]))
        add_solar_wing(m, (L[0] + sgn * 1.18, body_y + 0.24, L[2]), direction=sgn, n_panels=2, panel_w=1.02, panel_h=1.12, gap=0.045,
                       cols=6, rows=7, thickness=0.04, yoke=0.30, tilt=6)
    # RCS pods & hazard cameras & flag
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (L[0] + 0.96 * math.cos(a), body_y + 0.26, L[2] + 0.96 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=0.8)
    for xo in (-0.22, 0.22):
        m.cylinder('dark', 0.075, 0.085, 0.12, pos=(L[0] + xo, body_y + 0.12, L[2] + 0.95), rot=(math.pi / 2, 0, 0), seg=14)
        m.cylinder('lens', 0.06, 0.06, 0.03, pos=(L[0] + xo, body_y + 0.12, L[2] + 1.02), rot=(math.pi / 2, 0, 0), seg=14)
    m.flag((L[0] - 0.01, body_y - 0.05, L[2] + 0.968), (0, 0, 0), (0.34, 0.23))
    m.box('label', (0.26, 0.14, 0.015), pos=(L[0], body_y - 0.32, L[2] + 0.962))

    # ramp toward Yutu-2 (down to ground at y=0)
    ramp_dir = 0.55
    for dz in (-0.18, 0.18):
        m.box('titanium', (1.65, 0.035, 0.11), pos=(L[0] + 1.52, 0.45, L[2] + dz + 0.45), rot=(0, ramp_dir, -30))
    for k in range(8):
        t = k / 7.0
        m.box('steel', (0.05, 0.02, 0.40), pos=(L[0] + 0.95 + t * 1.10, 0.82 - t * 0.78, L[2] + 0.05 + t * 0.62), rot=(0, ramp_dir, 0))

    # ---------------- Yutu-2 rover ----------------
    Rpos = (2.05, 0.0, 1.12)
    ryaw = -0.46
    MR = mat4(Rpos, (0, ryaw * 180 / math.pi, 0))
    m.box('gold', (1.06, 0.46, 0.78), M=MR @ T(0, 0.63, 0), uv_scale=1.5)
    m.box('silver', (1.12, 0.055, 0.84), M=MR @ T(0, 0.88, 0))
    m.box('titanium', (1.10, 0.04, 0.82), M=MR @ T(0, 0.39, 0))
    # top solar panel (slightly raised on hinges like Yutu-2)
    m.panel(1.10, 0.88, 0.045, M=MR @ T(0, 0.97, -0.02) @ RX(math.radians(-8)), cols=6, rows=5)
    # 6 spoked wire-mesh wheels + rocker bogie suspension
    for sx in (-1, 1):
        for zi in (-0.31, 0.0, 0.31):
            wc = (MR @ np.array([sx * 0.62, 0.19, zi, 1]))[:3]
            # mesh wheel drum + hub + spokes + chevron grousers
            m.cylinder('steel', 0.16, 0.16, 0.13, M=MR @ T(sx * 0.62, 0.19, zi) @ RZ(math.pi / 2), seg=20, caps=False)
            base.add_wheel(m, wc, 0.19, 0.13, spokes=9, mat_tire='dark', mat_hub='goldmetal')
            p_hub = (MR @ np.array([sx * 0.46, 0.54, zi * 0.85, 1]))[:3]
            m.tube('titanium', p_hub, wc, 0.032, seg=8)
            if zi != 0:
                p2 = (MR @ np.array([sx * 0.46, 0.54, 0.0, 1]))[:3]
                m.tube('titanium', p_hub, p2, 0.026, seg=7)
            # steering knuckle
            m.cylinder('titanium', 0.045, 0.045, 0.10, M=MR @ T(sx * 0.60, 0.25, zi), seg=10)
    # camera mast with panoramic stereo cameras ("rabbit face")
    mast_b = (MR @ np.array([0.0, 0.90, 0.28, 1]))[:3]
    mast_t = (MR @ np.array([0.0, 1.55, 0.33, 1]))[:3]
    m.tube('titanium', mast_b, mast_t, 0.04, seg=12)
    m.cylinder('silver', 0.055, 0.055, 0.16, M=MR @ T(0, 1.22, 0.30), seg=14)
    m.box('titanium', (0.50, 0.06, 0.09), M=MR @ T(0, 1.62, 0.33))
    for sx in (-1, 1):
        m.box('white', (0.15, 0.14, 0.15), M=MR @ T(sx * 0.175, 1.63, 0.35), uv_scale=2.0)
        m.cylinder('goldmetal', 0.062, 0.062, 0.05, M=MR @ T(sx * 0.175, 1.63, 0.445) @ RX(math.pi / 2), seg=16)
        m.cylinder('lens', 0.048, 0.048, 0.02, M=MR @ T(sx * 0.175, 1.63, 0.47) @ RX(math.pi / 2), seg=16)
    # navigation cameras low on front
    for sx in (-1, 1):
        m.box('dark', (0.10, 0.09, 0.09), M=MR @ T(sx * 0.34, 0.82, 0.40))
        m.cylinder('lens', 0.03, 0.03, 0.03, M=MR @ T(sx * 0.34, 0.82, 0.45) @ RX(math.pi / 2), seg=10)
    # X-band dish + omni antenna
    add_dish_assembly(m, 0.25, 0.08, pos=(MR @ np.array([-0.26, 1.02, -0.26, 1]))[:3], rot=(-44, 0, 0), feed_len=0.18, struts=3)
    m.tube('titanium', (MR @ np.array([-0.26, 0.90, -0.26, 1]))[:3], (MR @ np.array([-0.26, 1.00, -0.26, 1]))[:3], 0.028, seg=8)
    m.tube('steel', (MR @ np.array([0.28, 0.88, -0.26, 1]))[:3], (MR @ np.array([0.34, 1.45, -0.38, 1]))[:3], 0.012, seg=6)
    # LPR low-frequency antenna booms (2 long rods extending out-back from rear)
    for sx in (-1, 1):
        p0 = (MR @ np.array([sx * 0.44, 0.66, -0.34, 1]))[:3]
        p1 = (MR @ np.array([sx * 1.32, 0.34, -0.92, 1]))[:3]
        m.tube('goldmetal', p0, p1, 0.015, seg=6)
        m.sphere('titanium', 0.04, pos=p0, seg=8, rings=6)
    # VNIS infrared imaging spectrometer & ASAN front payload
    m.box('silver', (0.28, 0.18, 0.14), M=MR @ T(0.0, 0.70, 0.42), uv_scale=2.0)
    m.cylinder('lens', 0.045, 0.045, 0.04, M=MR @ T(0.0, 0.70, 0.495) @ RX(math.pi / 2), seg=14)
    m.flag((MR @ np.array([0.0, 0.62, 0.396, 1]))[:3], (0, ryaw * 180 / math.pi, 0), (0.28, 0.19))
    return m


def build_change5():
    """Chang'e-5 lunar lander module standing on the Moon (no orbiter/ascender stack)."""
    m = Mesh()
    land_y = 1.26
    m.cylinder('gold', 1.02, 1.02, 0.98, pos=(0, land_y, 0), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='gold', uv_u=2.0, uv_v=0.8)
    for yy in (land_y - 0.49, land_y + 0.49):
        m.torus('titanium', 1.04, 0.04, pos=(0, yy, 0), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    for k in range(8):
        a = k * math.pi / 4 + math.pi / 8
        m.tube('titanium', (1.03 * math.cos(a), land_y - 0.49, 1.03 * math.sin(a)), (1.03 * math.cos(a), land_y + 0.49, 1.03 * math.sin(a)), 0.028, seg=6)
    for (dx, dz, ry) in ((0, 1, 0), (1, 0, math.pi / 2), (-1, 0, -math.pi / 2)):
        m.box('silver', (0.78, 0.62, 0.04), pos=(dx * 0.98, land_y + 0.02, dz * 0.98), rot=(0, ry, 0), uv_scale=1.2)
    # top deck + docking interface ring (kept open without ascender on top)
    m.box('silver', (1.34, 0.07, 1.34), pos=(0, land_y + 0.53, 0))
    m.cylinder('titanium', 0.52, 0.52, 0.14, pos=(0, land_y + 0.63, 0), seg=32, caps=False)
    m.torus('steel', 0.52, 0.04, pos=(0, land_y + 0.70, 0), seg=32, seg_r=6)
    # sealed lunar sample canister next to docking ring + avionics boxes
    m.cylinder('goldmetal', 0.20, 0.20, 0.22, pos=(-0.36, land_y + 0.67, -0.34), seg=24)
    m.torus('titanium', 0.20, 0.025, pos=(-0.36, land_y + 0.77, -0.34), seg=24, seg_r=6)
    m.box('white', (0.34, 0.20, 0.28), pos=(0.36, land_y + 0.66, -0.34), uv_scale=2.0)
    # star trackers + mast with stereo panoramic cameras
    m.tube('titanium', (0.36, land_y + 0.56, 0.34), (0.36, land_y + 1.02, 0.36), 0.032, seg=10)
    for sx in (-0.09, 0.09):
        m.box('dark', (0.12, 0.11, 0.12), pos=(0.36 + sx, land_y + 1.06, 0.38))
        m.cylinder('lens', 0.04, 0.04, 0.03, pos=(0.36 + sx, land_y + 1.06, 0.45), rot=(math.pi / 2, 0, 0), seg=14)
    # 4 landing legs + footpads bottom at y=0
    for (sx, sz) in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
        hip = (sx * 0.78, land_y + 0.18, sz * 0.78)
        knee = (sx * 1.22, land_y - 0.42, sz * 1.22)
        foot = (sx * 1.68, 0.12, sz * 1.68)
        m.tube('titanium', hip, foot, 0.062, seg=12)
        m.tube('goldmetal', (sx * 0.58, land_y - 0.08, sz * 0.58), knee, 0.044, seg=10)
        m.tube('goldmetal', knee, foot, 0.038, seg=10)
        m.sphere('goldmetal', 0.09, pos=hip, seg=12, rings=8)
        m.sphere('goldmetal', 0.08, pos=knee, seg=10, rings=8)
        m.cylinder('titanium', 0.25, 0.29, 0.05, pos=(foot[0], 0.025, foot[2]), seg=24)
        m.sphere('silver', 0.23, pos=(foot[0], 0.06, foot[2]), scale=(1, 0.30, 1), seg=20, rings=8)
        # lunar contact sensor rod
        m.tube('steel', (foot[0], 0.05, foot[2]), (foot[0] + sx * 0.12, 0.0, foot[2] + sz * 0.12), 0.01, seg=6)
    # main engine bell (above footpads)
    add_thruster_cluster(m, (0, land_y - 0.50, 0), count=1, bell_r=0.32, bell_h=0.44, center=True)
    # 2 solar wings +-X
    for sgn in (1, -1):
        m.box('titanium', (0.24, 0.28, 0.40), pos=(sgn * 1.12, land_y + 0.14, 0))
        add_solar_wing(m, (sgn * 1.26, land_y + 0.16, 0), direction=sgn, n_panels=2, panel_w=0.90, panel_h=1.08, gap=0.045,
                       cols=5, rows=6, thickness=0.04, yoke=0.28, tilt=6)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (1.10 * math.cos(a), land_y - 0.26, 1.10 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=0.8)
    # sampling robotic arm on -Z/+X side: shoulder -> upper boom -> elbow -> forearm -> scoop
    sh = (0.52, land_y - 0.05, -0.98)
    el = (1.28, land_y - 0.36, -1.48)
    wr = (1.52, 0.40, -1.72)
    sc = (1.62, 0.12, -1.86)
    m.sphere('titanium', 0.12, pos=sh, seg=14, rings=10)
    m.tube('titanium', sh, el, 0.052, seg=10)
    m.sphere('goldmetal', 0.10, pos=el, seg=14, rings=10)
    m.tube('titanium', el, wr, 0.044, seg=10)
    m.sphere('titanium', 0.075, pos=wr, seg=12, rings=8)
    m.tube('titanium', wr, sc, 0.032, seg=8)
    # sampling scoop bowl
    m.sphere('silver', 0.15, pos=(sc[0] + 0.04, 0.10, sc[2] - 0.05), scale=(1, 0.55, 1.3), seg=16, rings=10)
    # rotary-percussive deep drill rig on -X/-Z side + drill string down near ground
    m.box('titanium', (0.26, 0.36, 0.26), pos=(-0.78, land_y - 0.20, -0.85))
    m.cylinder('goldmetal', 0.09, 0.09, 0.55, pos=(-0.98, land_y - 0.52, -1.04), seg=16)
    m.cylinder('steel', 0.04, 0.04, land_y - 0.65, pos=(-0.98, (land_y - 0.65) * 0.5 + 0.05, -1.04), seg=12)
    # cameras & flag
    for xo in (-0.24, 0.24):
        m.cylinder('dark', 0.085, 0.095, 0.12, pos=(xo, land_y + 0.20, 1.0), rot=(math.pi / 2, 0, 0), seg=14)
        m.cylinder('lens', 0.068, 0.068, 0.03, pos=(xo, land_y + 0.20, 1.07), rot=(math.pi / 2, 0, 0), seg=14)
    m.flag((0.0, land_y - 0.04, 1.025), (0, 0, 0), (0.38, 0.26))
    m.box('label', (0.28, 0.15, 0.015), pos=(0.0, land_y - 0.30, 1.02))
    return m


def build_tianwen1():
    """Tianwen-1 landing platform + Zhurong rover standing on Mars (no disc/capsule/orbiter)."""
    m = Mesh()
    # ---------------- Landing platform (left) ----------------
    L = (-1.25, 0.0, -0.15)
    body_y = 1.08
    m.cylinder('gold', 0.88, 0.88, 0.78, pos=(L[0], body_y, L[2]), seg=8, rot=(0, math.pi / 8, 0), caps=True, cap_mat='bus', uv_u=2.0, uv_v=0.8)
    for yy in (body_y - 0.39, body_y + 0.39):
        m.torus('titanium', 0.90, 0.04, pos=(L[0], yy, L[2]), seg=8, rot=(0, math.pi / 8, 0), seg_r=6)
    for (dx, dz, ry) in ((0, 1, 0), (1, 0, math.pi / 2), (-1, 0, -math.pi / 2)):
        m.box('white', (0.62, 0.46, 0.035), pos=(L[0] + dx * 0.85, body_y, L[2] + dz * 0.85), rot=(0, ry, 0), uv_scale=2.0)
    m.box('silver', (1.26, 0.07, 1.26), pos=(L[0], body_y + 0.43, L[2]))
    # top deck solar cells + platform comm antenna mast + camera
    m.panel(0.62, 0.62, 0.04, pos=(L[0] - 0.22, body_y + 0.49, L[2] - 0.22), cols=4, rows=4)
    m.tube('titanium', (L[0] - 0.34, body_y + 0.46, L[2] - 0.34), (L[0] - 0.38, body_y + 1.35, L[2] - 0.38), 0.032, seg=10)
    add_dish_assembly(m, 0.24, 0.08, pos=(L[0] - 0.38, body_y + 1.36, L[2] - 0.36), rot=(-35, 0, 20), feed_len=0.18, struts=3)
    m.box('dark', (0.18, 0.13, 0.14), pos=(L[0] + 0.30, body_y + 0.56, L[2] + 0.32))
    m.cylinder('lens', 0.05, 0.05, 0.03, pos=(L[0] + 0.30, body_y + 0.56, L[2] + 0.40), rot=(math.pi / 2, 0, 0), seg=14)
    for (sx, sz) in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
        hip = (L[0] + sx * 0.70, body_y - 0.20, L[2] + sz * 0.70)
        knee = (L[0] + sx * 1.08, body_y - 0.44, L[2] + sz * 1.08)
        foot = (L[0] + sx * 1.52, 0.11, L[2] + sz * 1.52)
        m.tube('titanium', hip, foot, 0.06, seg=12)
        m.tube('goldmetal', (L[0] + sx * 0.52, body_y, L[2] + sz * 0.52), knee, 0.04, seg=8)
        m.tube('goldmetal', knee, foot, 0.036, seg=8)
        m.sphere('goldmetal', 0.09, pos=hip, seg=12, rings=8)
        m.cylinder('titanium', 0.25, 0.29, 0.05, pos=(foot[0], 0.025, foot[2]), seg=24)
        m.sphere('silver', 0.22, pos=(foot[0], 0.055, foot[2]), scale=(1, 0.30, 1), seg=20, rings=8)
    add_thruster_cluster(m, (L[0], body_y - 0.40, L[2]), count=1, bell_r=0.26, bell_h=0.34, center=True)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        add_rcs_pod(m, (L[0] + 0.94 * math.cos(a), body_y + 0.20, L[2] + 0.94 * math.sin(a)), rot=(0, -a * 180 / math.pi, 0), scale=0.75)
    m.flag((L[0] - 0.01, body_y - 0.05, L[2] + 0.875), (0, 0, 0), (0.32, 0.21))
    # ramp down to Zhurong
    for dz in (-0.16, 0.16):
        m.box('titanium', (1.50, 0.035, 0.10), pos=(L[0] + 1.38, 0.38, L[2] + dz + 0.42), rot=(0, 0.32, -27))
    for k in range(7):
        t = k / 6.0
        m.box('steel', (0.045, 0.02, 0.36), pos=(L[0] + 0.86 + t * 1.04, 0.66 - t * 0.62, L[2] + 0.05 + t * 0.35), rot=(0, 0.32, 0))

    # ---------------- Zhurong rover (right) ----------------
    Rpos = (1.75, 0.0, 1.15)
    ryaw = -0.40
    MR = mat4(Rpos, (0, ryaw * 180 / math.pi, 0))
    m.box('gold', (1.34, 0.54, 0.92), M=MR @ T(0, 0.82, 0), uv_scale=1.1)
    m.box('silver', (1.42, 0.08, 0.98), M=MR @ T(0, 1.12, 0))
    # 4 butterfly solar panels (iconic angled wings)
    for sx in (-1, 1):
        for zi in (-1, 1):
            M_p = MR @ T(sx * 0.48, 1.28, zi * 0.42) @ RZ(math.radians(-sx * 15)) @ RX(math.radians(-zi * 5))
            m.panel(0.74, 0.66, 0.045, M=M_p, cols=4, rows=4)
        m.tube('goldmetal', (MR @ np.array([sx * 0.20, 1.18, -0.68, 1]))[:3], (MR @ np.array([sx * 0.20, 1.18, 0.68, 1]))[:3], 0.034, seg=8)
    # 6 wheels + rocker bogie active suspension
    for sx in (-1, 1):
        for zi in (-0.40, 0.0, 0.40):
            wc = (MR @ np.array([sx * 0.78, 0.225, zi, 1]))[:3]
            m.cylinder('steel', 0.19, 0.19, 0.15, M=MR @ T(sx * 0.78, 0.225, zi) @ RZ(math.pi / 2), seg=20, caps=False)
            base.add_wheel(m, wc, 0.225, 0.16, spokes=9, mat_tire='dark', mat_hub='goldmetal')
            p_hub = (MR @ np.array([sx * 0.58, 0.74, zi * 0.86, 1]))[:3]
            m.tube('titanium', p_hub, wc, 0.04, seg=8)
            if zi != 0:
                p2 = (MR @ np.array([sx * 0.58, 0.74, 0.0, 1]))[:3]
                m.tube('titanium', p_hub, p2, 0.03, seg=7)
    # mast with twin stereo cameras
    m.tube('titanium', (MR @ np.array([0.0, 1.12, 0.34, 1]))[:3], (MR @ np.array([0.0, 1.86, 0.42, 1]))[:3], 0.046, seg=12)
    for sx in (-1, 1):
        m.box('dark', (0.19, 0.16, 0.16), M=MR @ T(sx * 0.175, 1.94, 0.43))
        m.cylinder('lens', 0.062, 0.062, 0.04, M=MR @ T(sx * 0.175, 1.94, 0.52) @ RX(math.pi / 2), seg=16)
        m.cylinder('goldmetal', 0.072, 0.072, 0.025, M=MR @ T(sx * 0.175, 1.94, 0.54) @ RX(math.pi / 2), seg=16)
    m.box('titanium', (0.50, 0.065, 0.09), M=MR @ T(0, 1.94, 0.38))
    # rear dish + MarMS magnetic boom + MarSCoDe front payload + flag
    add_dish_assembly(m, 0.26, 0.09, pos=(MR @ np.array([-0.32, 1.24, -0.38, 1]))[:3], rot=(-46, 0, 0), feed_len=0.19, struts=3)
    m.tube('titanium', (MR @ np.array([-0.32, 1.14, -0.38, 1]))[:3], (MR @ np.array([-0.32, 1.22, -0.38, 1]))[:3], 0.028, seg=8)
    m.tube('steel', (MR @ np.array([0.40, 1.10, -0.48, 1]))[:3], (MR @ np.array([0.82, 1.48, -1.0, 1]))[:3], 0.02, seg=6)
    m.box('goldmetal', (0.13, 0.12, 0.13), M=MR @ T(0.82, 1.50, -1.01))
    m.box('silver', (0.32, 0.19, 0.15), M=MR @ T(-0.24, 0.88, 0.49), uv_scale=2.0)
    m.flag((MR @ np.array([0.0, 0.80, 0.467, 1]))[:3], (0, ryaw * 180 / math.pi, 0), (0.30, 0.20))
    return m


def rebuild(names=None):
    targets = names or ['change4', 'change5', 'tianwen1', 'chandrayaan']
    for nm in targets:
        if nm == 'chandrayaan':
            orig_disc = base.add_disc_base
            base.add_disc_base = lambda *a, **k: None
            try:
                m = base.build_chandrayaan()
            finally:
                base.add_disc_base = orig_disc
        elif nm == 'change4':
            m = build_change4()
        elif nm == 'change5':
            m = build_change5()
        elif nm == 'tianwen1':
            m = build_tianwen1()
        else:
            continue
        info = m.write_glb(os.path.join(OUT, nm + '.glb'), nm)
        print('%-12s -> %d KB, tris=%d, mats=%d' % (nm, info['kb'], info['tris'], info['materials']))


if __name__ == '__main__':
    rebuild(sys.argv[1:] or None)
