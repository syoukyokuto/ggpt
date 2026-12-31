#!/usr/bin/env python3
"""Generate V9 native field-switch reference vectors with Unicorn.

The ROM is read from the V9_ROM environment variable; no ROM data is written
to the fixture.  Pass an optional output path as the first argument.
"""
import os
import sys
from pathlib import Path

try:
    from unicorn import *
    from unicorn.arm_const import *
except ImportError as exc:
    raise SystemExit('Install Unicorn Python (pip install unicorn) to run this ARM reference generator') from exc
import json
import hashlib

ROM_PATH = os.environ.get('V9_ROM')
if not ROM_PATH:
    raise SystemExit('set V9_ROM to a local V9 H717 ROM; no ROM is stored in the repository')
OFFSET = int(os.environ.get('V9_XIP_TO_FILE_OFFSET', '0x2e040'), 0)
ROM = Path(ROM_PATH).read_bytes()
if len(ROM) < OFFSET + 0x100000:
    raise SystemExit('V9_ROM is not the expected H717 container')


def make_harness():
    u=Uc(UC_ARCH_ARM,UC_MODE_THUMB|UC_MODE_MCLASS)
    rom=0x10000000; u.mem_map(rom,0x1000000); u.mem_write(rom,ROM[OFFSET:OFFSET+0x100000])
    u.mem_map(0x18000000,0x40000)
    S=0x18000be8; Q=S-4; O=0x18028000; sp=0x18037000
    def write(a,v,n=1):u.mem_write(a,v.to_bytes(n,'little'))
    def rd(a,n=1):return int.from_bytes(u.mem_read(a,n),'little')
    write(0x1801417c,O,4)
    # arm.py's menu object is zero-initialised and needs these two boot seeds.
    write(S+0x84,0x55);write(S+0xf0b,0x5a)
    def run(at,finish,a=0,c=0,count=2000000):
        u.reg_write(UC_ARM_REG_SP,sp);u.reg_write(UC_ARM_REG_LR,rom+finish+1)
        u.reg_write(UC_ARM_REG_R0,a);u.reg_write(UC_ARM_REG_R1,c)
        u.emu_start(rom+at+1,rom+finish,count=count)
        if u.reg_read(UC_ARM_REG_PC)!=rom+finish: raise RuntimeError(('stop',hex(u.reg_read(UC_ARM_REG_PC)),hex(rom+finish)))
        return u.reg_read(UC_ARM_REG_R0)
    def menu():
        run(0x265e2,0x265e6,O+76)
        return rd(O+83)
    def select(i):
        write(O+72,i)
        slot=run(0x416b8,0x416bc,O+i,i)
        write(S+0x1ef,slot)
        return slot
    return u,write,rd,run,menu,select,Q

def case_main():
    u,write,rd,run,menu,select,Q=make_harness()
    q=bytearray(4096)
    q[0x88]=0x55
    for a,b in [(0x104,0x10A),(0x162,0x168),(0x1AA,0x1F2),(0x1F8,0x204)]:
        for x in range(a,b): q[x]=(0x40+((x-a)%0x40))
    q[0x89]=0x01
    for x in range(0xF10,0xF70): q[x]=0x80+((x-0xF10)%0x40)
    q[0xF70]=0x05
    q[0xF0F]=0x00
    q[0xFC1]=0xB7;q[0xFC0]=0;q[0xFC4]=0
    q[0x1F3]=0;q[0xF04]=0
    q[0x135]=5;q[0x136:0x13B]=bytes([0,1,2,6,10])
    for j in range(5):
        for k in range(11): q[0xFC8+j*11+k]=0x20*(j+1)+k
    # healthy stage-5 pet: visits and maturity advancement pass their checks
    q[0x124]=0;q[0x12C]=(5<<2)&0x1C;q[0x130]=6;q[0x131]=20;q[0x152]=0
    u.mem_write(Q,bytes(q))
    if menu()!=11: raise RuntimeError('menu did not build 11 entries')
    sequence=[0]+[region for _ in range(10) for region in range(11)]
    steps=[]
    for region in sequence:
        slot=select(region)
        page=bytes(u.mem_read(Q,4096))
        steps.append({'region':region,'slot':slot,'sha256':hashlib.sha256(page).hexdigest(),
                      'state':page[0xFC0],'marker':page[0xFC1],'group':page[0xF04],'field':page[0x1F3]})
    return {'name':'ten_rounds_all_regions_with_visits','initialPage':bytes(q).hex(),
            'steps':steps,'finalPage':bytes(u.mem_read(Q,4096)).hex()}

def case_dna():
    u,write,rd,run,menu,select,Q=make_harness()
    q=bytearray(4096);q[0x88]=0x55
    q[0x89]=0x01;q[0xFC1]=0xB7;q[0xFC0]=0;q[0xFC4]=0
    q[0x1F3]=1;q[0xF04]=1;q[0xF0F]=0x00
    q[0x135]=5;q[0x136:0x13B]=bytes([0,1,2,6,10])
    q[0x124]=0;q[0x12C]=(5<<2)&0x1C;q[0x130]=6;q[0x131]=20;q[0x152]=0
    for j in range(5):
        for k in range(11):q[0xFC8+j*11+k]=0x20*(j+1)+k
    u.mem_write(Q,bytes(q))
    if menu()!=11:raise RuntimeError('menu did not build')
    steps=[]
    for region in [0,6,3,8,1,5,10,2]:
        slot=select(region);page=bytes(u.mem_read(Q,4096))
        steps.append({'region':region,'slot':slot,'sha256':hashlib.sha256(page).hexdigest(),
                      'state':page[0xFC0],'marker':page[0xFC1],'group':page[0xF04],'field':page[0x1F3],
                      'dna':list(page[0x136:0x13B])})
    return {'name':'native_group_one_first_switch_with_dna_normalisation','initialPage':bytes(q).hex(),
            'steps':steps,'finalPage':bytes(u.mem_read(Q,4096)).hex()}


def menu_case(marker, bank0_visit, bank0_maturity):
    u,write,rd,run,menu,select,Q=make_harness()
    q=bytearray(4096);q[0x88]=0x55
    q[0xFC1]=marker;q[0xFC0]=0;q[0xFC4]=0;q[0x1F3]=0;q[0xF04]=0;q[0xF0F]=0x5A
    q[0xFC8+9]=bank0_visit;q[0xFC8+10]=bank0_maturity
    u.mem_write(Q,bytes(q))
    # menu build is the real six-field hook that calls bank_ok/register_star
    run(0x265e2,0x265e6,0x18028000+76)
    return {'marker':marker,'bank0Visit':bank0_visit,'bank0Maturity':bank0_maturity,
            'menuCount':rd(0x18028000+83),'markerAfter':rd(Q+0xFC1)}

fixture={'generator':'Unicorn native V9 field-confirm hook at XIP 0x100416B8; fields.s/stock six-field switch at 0x100FEE2E',
         'note':'No ROM bytes are included; arithmetic fields and synthetic page patterns only.',
         'cases':[case_main(),case_dna()],
         'menuCases':[menu_case(0,0,0),menu_case(0,1,0),menu_case(0,0,1),menu_case(0,1,2),menu_case(0xB7,1,2)]}
ROOT = Path(__file__).resolve().parent.parent
out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'tests' / 'fixtures' / 'v9-region-arm.json'
out.write_text(json.dumps(fixture,indent=1))
print('wrote',out,'cases',len(fixture['cases']))
