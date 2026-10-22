import json, time, urllib.request
schema={"type":"object","properties":{"intent":{"type":"string","enum":["new_diagram","modify_diagram","clarification"]},"operations":{"type":"array","items":{"type":"object","properties":{"op":{"type":"string","enum":["add_step","insert_between","connect","disconnect","rename","remove","set_edge_label"]},"ref":{"type":["string","null"]},"from":{"type":["string","null"]},"to":{"type":["string","null"]},"label":{"type":["string","null"]},"node_type":{"type":["string","null"]},"edge_label":{"type":["string","null"]},"reconnect":{"type":["string","null"]}},"required":["op","ref","from","to","label","node_type","edge_label","reconnect"]}},"question":{"type":["string","null"]}},"required":["intent","operations","question"]}
graph='''NODES\n- Start [start]\n- User Creation [process]\n- Email Verification [process]\n- Verification Successful? [decision]\n- Account Activation [process]\n- Welcome Message [process]\n- End [end]\n\nEDGES\n- Start -> User Creation\n- User Creation -> Email Verification\n- Email Verification -> Verification Successful?\n- Verification Successful? -> User Creation (label: No)\n- Verification Successful? -> Account Activation (label: Yes)\n- Account Activation -> Welcome Message\n- Welcome Message -> End'''
commands=[
'بين activation و welcome message ضيف خطوة اسمها Create Customer Profile',
'بعد الـ verification ضيف Fraud Check',
'لو الـ profile فشل رجعه للـ Account Activation']
for command in commands:
 p=f'''You are a diagram command parser. Return only JSON matching the schema. Interpret Egyptian Arabic mixed with English technical terms. Current graph:\n{graph}\nCommand: {command}\n'''
 body=json.dumps({'model':'qwen3.5:4b','prompt':p,'stream':False,'format':schema,'options':{'temperature':0},'think':False}).encode()
 req=urllib.request.Request('http://localhost:11434/api/generate',data=body,headers={'Content-Type':'application/json'})
 t=time.perf_counter()
 try:
  with urllib.request.urlopen(req,timeout=180) as resp: out=json.load(resp)
  dt=time.perf_counter()-t
  print(json.dumps({'command':command,'seconds':round(dt,2),'response':out.get('response'),'thinking':out.get('thinking'),'eval_count':out.get('eval_count')},ensure_ascii=False))
 except Exception as e: print(json.dumps({'command':command,'error':repr(e)},ensure_ascii=False))
