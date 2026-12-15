"""Analyze an extracted KPW6 5.18.1 or 5.20.1 HBC with Sighery/hbctool (version 84)."""
from pathlib import Path
import argparse
import gettext
import hashlib
import io
import json
from hbctool import hbc
from hbctool.hbc.hbc84.translator import operand_type

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('firmware_directory', type=Path)
folder = parser.parse_args().firmware_directory
build = (folder / 'version.txt').read_text().splitlines()[0]
version = {
    'System Software Version: 050-juno_2001_sangria_bellatrix4-489390': '5.20.1',
    'System Software Version: 025-juno_1801_sangria_bellatrix4-441755': '5.18.1',
}[build]
expected_count = 2 if version == '5.20.1' else 1
original = (folder / 'KPPMainApp.js.hbc').read_bytes()
bytecode = hbc.load(io.BytesIO(original))
assert bytecode.getVersion() == 84
assert bytecode.getHeader()['fileLength'] == len(original)
headers = bytecode.getObj()['functionHeaders']
keys = {
    'library.dialog.error.cloud_not_available.error_header',
    'library.dialog.error.cloud_not_available.error_body',
    'library.dialog.error.cloud_not_available.register_button',
    'library.dialog.error.cloud_not_available.close_button',
}
dialogs, cloud_props, empty_functions = [], [], []
functions = [bytecode.getFunction(fid, disasm=True) for fid in range(len(headers))]
for fid, fun in enumerate(functions):
    if fun.name == 'invokeDeviceNotRegisteredDialog':
        dialogs.append(fid)
    strings = {bytecode.getString(a.arg_value).val for i in fun.instructions for a in i.arguments if a.is_string}
    if keys <= strings:
        cloud_props.append(fid)
    if fun.header['bytecodeSizeInBytes'] == 4 and fun.header['paramCount'] == 1 and fun.header['environmentSize'] == 0:
        if [i.instruction for i in fun.instructions] == ['LoadConstUndefined', 'Ret']:
            if all(i.arguments[0].arg_value == 0 for i in fun.instructions):
                empty_functions.append(fid)

assert len(cloud_props) == expected_count, cloud_props
legacy_props = [fid for fid in cloud_props if functions[fid].name == 'modalProps']
assert len(legacy_props) == 1
candidates = []
for fid, fun in enumerate(functions):
    closures = {i.arguments[-1].arg_value for i in fun.instructions if i.instruction.startswith('CreateClosure')}
    if not closures.intersection(legacy_props):
        continue
    position = fun.header['offset']
    for index, inst in enumerate(fun.instructions):
        size = 1 + sum(operand_type[a.arg_type][0] for a in inst.arguments)
        if inst.instruction == 'CreateClosure' and inst.arguments[-1].arg_value in dialogs:
            assert [a.arg_type for a in inst.arguments] == ['Reg8', 'Reg8', 'UInt16']
            following = fun.instructions[index + 1]
            assert following.instruction == 'PutById'
            assert following.arguments[1].arg_value == inst.arguments[0].arg_value
            assert bytecode.getString(following.arguments[-1].arg_value).val == 'invokeDeviceNotRegisteredDialog'
            candidates.append((fid, index, position + 3, inst.arguments[-1].arg_value))
        position += size
    assert position == fun.header['offset'] + fun.header['bytecodeSizeInBytes']

assert len(candidates) == 1, candidates
# The new library renders the same popup through a dedicated useEffect callback.
new_dialogs=[]
for fid, fun in enumerate(functions):
    strings={bytecode.getString(a.arg_value).val for i in fun.instructions for a in i.arguments if a.is_string}
    if {'library.device.not.registered.dialog', 'launchLibraryDialog', 'isDeviceRegistered'} <= strings:
        new_dialogs.append(fid)
assert new_dialogs == ([14988] if version == '5.20.1' else [])
for fid,fun in enumerate(functions):
    position=fun.header['offset']
    for index,inst in enumerate(fun.instructions):
        if inst.instruction == 'CreateClosure' and inst.arguments[-1].arg_value in new_dialogs:
            assert fid==14930 and index==334
            assert fun.instructions[index-6].instruction=='GetByIdShort'
            assert bytecode.getString(fun.instructions[index-6].arguments[-1].arg_value).val=='useEffect'
            assert fun.instructions[index+1].instruction=='Call3'
            candidates.append((fid,index,position+3,inst.arguments[-1].arg_value))
        position+=1+sum(operand_type[a.arg_type][0] for a in inst.arguments)
assert len(candidates)==expected_count, candidates
noop=max(fid for fid in empty_functions if fid < min(c[-1] for c in candidates))
assert hashlib.sha1(original[:-20]).digest()==original[-20:]
patched=bytearray(original)
patches=[]
for parent,index,offset,dialog in candidates:
    old,new=dialog.to_bytes(2,'little'),noop.to_bytes(2,'little')
    assert original[offset:offset+2]==old
    patched[offset:offset+2]=new
    patches.append(dict(parent_function=parent,instruction_index=index,dialog_function=dialog,
                        noop_function=noop,offset=offset,original_bytes=old.hex(),patched_bytes=new.hex()))
patched[-20:]=hashlib.sha1(patched[:-20]).digest()
parsed=hbc.load(io.BytesIO(patched))
assert parsed.getObj()['functionHeaders']==headers
changes={p['parent_function']:p for p in patches}
for fid,before in enumerate(functions):
    after=parsed.getFunction(fid,disasm=True)
    if fid in changes:
        index=changes[fid]['instruction_index']
        assert before.instructions[:index]==after.instructions[:index]
        assert before.instructions[index+1:]==after.instructions[index+1:]
        assert after.instructions[index].arguments[-1].arg_value==noop
        assert before.instructions[index].arguments[:-1]==after.instructions[index].arguments[:-1]
    else:
        # JSON preserves the disassembled structure while treating NaN constants
        # consistently. Their actual bytes are checked below as well.
        assert json.dumps(before,sort_keys=True)==json.dumps(after,sort_keys=True), fid

allowed={i for p in patches for i in range(p['offset'],p['offset']+2)}|set(range(len(original)-20,len(original)))
assert all(i in allowed for i,(a,b) in enumerate(zip(original,patched)) if a!=b)
restored=bytearray(patched)
for p in patches:
    restored[p['offset']:p['offset']+2]=bytes.fromhex(p['original_bytes'])
restored[-20:]=hashlib.sha1(restored[:-20]).digest()
assert restored==original
(folder/'KPPMainApp.js.hbc.patched').write_bytes(patched)
result=dict(version=version,build=build,
            file_size=len(original),function_count=len(headers),
            original_sha256=hashlib.sha256(original).hexdigest(),patched_sha256=hashlib.sha256(patched).hexdigest(),
            patches=patches,footer_offset=len(original)-20,
            original_footer=original[-20:].hex(),patched_footer=bytes(patched[-20:]).hex(),cloud_props=cloud_props)
(folder/'patch-parameters.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result,indent=2),flush=True)
with (folder / 'mainapp.mo').open('rb') as f:
    translations = gettext.GNUTranslations(f)
for key in sorted(keys):
    print(key, repr(translations.gettext(key)))

def show(fid):
    fun = functions[fid]
    print('Function', fid, repr(fun.name), fun.header)
    for inst in fun.instructions:
        print(inst.instruction, [bytecode.getString(a.arg_value).val if a.is_string else a.arg_value for a in inst.arguments])

for fid in [*[p['parent_function'] for p in patches], *[p['dialog_function'] for p in patches],noop,*cloud_props]:
    show(fid)
print('All function instructions verified; only the selected closure references and SHA-1 footer changed.')
