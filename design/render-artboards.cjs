// Run after building frontend. All HTTP requests are intercepted with local files or fictional data.
const {chromium}=require('playwright')
const {writeFileSync,mkdirSync}=require('node:fs')
const {join}=require('node:path')
const serialize=require('./svg-layers.cjs')
const dest=process.env.ARTBOARDS || 'design/figma-template'
mkdirSync(dest,{recursive:true})
const uni='KeiWallet University', date='2026-12-15T04:00:00Z', expiresAt='2026-12-16T07:05:00Z'
const hash='0x'+'a851cb72'.repeat(8),addr=hash.slice(0,42)
const students=['Ariun Bat','Davaa Nandin-Erdene','Saruul Enkh','Temuulen Gan','Nomin Tuya'].map((fullName,i)=>({
 id:'s'+i,fullName,studentNumber:'B23'+(1001+i),email:fullName.split(' ')[0].toLowerCase()+'.demo@example.test',
 enrollmentStatus:i===4?'INACTIVE':'ENROLLED',active:i!==1,walletKeyRegistered:i===0,identity:{department:'Software Engineering'}
}))
const cert={id:'credential-demo',kind:'ENROLLMENT',detail:null,issuerName:uni,studentName:'Ariun Bat',studentNumber:'B231001',
 issueDate:'2026-09-01',expirationDate:'2027-06-30',status:'ACTIVE',holderBound:true,chainRequired:true,anchorTx:hash,history:{issuedAt:date,issuedBy:'University Registrar'},batch:{size:10,index:0,root:hash}}
const developer={organization:'Campus Transit',email:'transit@example.test'}
const app={id:'p',name:'Campus Transit',website:'https://transit.example.test',purpose:'Confirm enrollment for a discounted 30-day bus pass.',institutionId:'kw',status:'PENDING',submittedAt:date,developer}
const schools=[uni,'Pinehaven University','Harusora Institute of Technology','Yunhe International Academy'].map((name,i)=>({name,slug:'campus-'+i,id:'u'+i,signer:addr,status:i===1?'Pending':'Active',countryCode:['MN','US','JP','CN'][i],history:[]}))
const fixture={
 'student/credentials':{credentials:[cert]}, 'student/credentials/identity':students[0],
 'student/credentials/activity':{events:['Credential export','Sharing link','Partner approval'].map((action,i)=>({id:String(i),action,source:i===2?'Campus Transit':'Student wallet',outcome:i===2?'Approved':'Created',createdAt:date})),more:false},
 'student/wallet/connections':{apps:['KeiMusic','Campus Transit'].map((name,i)=>({id:String(i),name,since:date}))},
 'student/wallet/requests/demo':{verifierName:'Internship Office',claims:['Name and issuing university','Certificate type and dates','Current registry status'],expiresAt},
 live:{token:'demo',viewerToken:'view',expiresAt},'live/result/view':{phase:'WAITING'},
 'verify/demo':{result:'VERIFIED',checks:{issuerApproved:true,signatureValid:true,registryMatched:true,credentialActive:true,walletControl:null},credential:cert,evidence:{address:addr,chainId:64178,anchor:{hash,block:104},revocation:null}},
 'admin/students':{students,total:students.length,invitationDelivery:'preview'},
 'admin/students/import/preview':{rows:students.slice(0,3).map((s,i)=>({...s,line:i+2,action:['unchanged','update','create'][i]})),fingerprint:'preview'},
 'admin/credentials':{credentials:[cert],total:1},
 'admin/staff':{members:['REGISTRAR','SUPPORT','AUDITOR'].map((role,i)=>({role,id:'m'+i,fullName:['Oyun Bold','Anu Dorj','Bilguun Enkh'][i],email:role.toLowerCase()+'@example.test',disabled:false}))},
 'admin/staff/universities':{universities:schools}, 'admin/partners':[app],
 developers:{developer,institutions:schools,applications:[{...app,status:'APPROVED',institution:{name:uni},apiKey:{suffix:'73bc',createdAt:date}}]},
 'admin/explorer':{head:112,chainId:64178,address:addr,issuer:uni,start:93,end:112,next:92,events:[{hash,block:104,operation:'Merkle batch · 10 credentials',status:'Anchored',timestamp:Date.parse(date),fingerprint:hash}]},
 'admin/explorer/network':{qbft:true,ready:true,governance:true,reports:[1,2,3,4].map(n=>({n,height:112,state:'online'}))},
 'admin/governance':{voter:uni,institutions:schools,council:addr,items:[{id:hash,target:schools[1].name,action:'Admit',state:'Open',voters:schools.slice(2).map(s=>s.name),voted:false,deadline:Date.parse(expiresAt),signer:addr,value:hash}]},
 'admin/analytics':{registered:1200,enrolled:1164,wallets:850,issued:900,revoked:4,anchors:900,issuanceTransactions:90,pending:0,approvals:450,checks:720,verified:710,failed:10,connected:212,partners:1,recovery:5,recovering:1,registry:'Connected',types:[{kind:'ENROLLMENT',_count:900}]},
 'admin/jobs':{jobs:[{id:'job',kind:'ISSUE',state:'COMPLETE',processed:10,total:10,pending:0,createdAt:date,actor:'University Registrar',failures:[],batch:{size:10,root:hash,tx:hash}}]}
}
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN})
 try{
 const page=await browser.newPage({viewport:{width:1440,height:960},locale:'en-US',timezoneId:'Asia/Ulaanbaatar'})
 page.on("pageerror",error=>console.error(error.message))
 page.setDefaultTimeout(2800)
 let role,setup=false
 page.on('pageerror',err=>console.error('React error',err.message))
 await page.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(url.hostname!=='keiwallet.test')return route.abort()
  const path=url.pathname
  if(path.startsWith('/api/')){
   const key=path.slice(5)
   const data=key==='auth/session'?{account:role?{role,id:'demo',institution:uni,fullName:role==='STUDENT'?'Ariun Bat':'University Administrator',institutionCountryCode:'MN'}:null}
    :key==='student/wallet/key'?{publicKey:setup?null:'demo',recoveryPending:false}:fixture[key]
   if(data===undefined)console.error('Missing fixture',key)
   return route.fulfill({json:data??{}})
  }
  const file=path==='/'?'frontend/dist/index.html':['/style.css','/app.js'].includes(path)?'verifier'+path:path.startsWith('/standalone/')?'verifier/'+path.slice(12):'frontend/dist'+path
  if(!/^(frontend\/dist\/(assets\/[^/]+|index.html|suite.css)|verifier\/(app.js|index.html|style.css))$/.test(file))return route.abort()
  return route.fulfill({path:file})
 })
 const pause=async()=>{await page.waitForTimeout(200);await page.evaluate(()=>document.fonts.ready)}
 const go=async(hash,user=null)=>{
  role=user
  await page.goto('about:blank')
  await page.goto('https://keiwallet.test/'+hash)
  await pause()
 }
 const click=async name=>{await page.getByText(name,{exact:true}).first().click();await pause()}
 const save=async(name,mode='')=>{
  await page.evaluate(()=>{window.scrollTo(0,0);document.activeElement.blur()})
  await pause()
  const text=await page.locator('body').innerText()
  if(!text.trim()||text.includes('could not reach'))throw Error(name+' failed')
  const svg=await page.evaluate(serialize,mode)
  writeFileSync(join(dest,name+'.svg'),svg)
  console.log(name,svg.length)
 }
 await go('#home');await save('home-landing');await save('public-header','header')
 await go('#account');await save('account-sign-in')
 await click('Activate student account');await save('student-activation')
 await click('Forgot password?');await save('student-password-reset')
 await go('#verify');await save('public-verifier-input')
 await go('#verify/demo');await save('public-verifier')
 await go('#request');await page.fill('[name=verifierName]','Internship Office');await click('Create QR request');await save('live-verification-request')
 await go('#developers');await save('developer-portal')
 await go('#present/demo','STUDENT');await save('student-approve-request')
 fixture['student/wallet/requests/demo']={verifierName:'Campus Transit',partner:true,organization:'Campus Transit',website:'https://transit.example.test',claims:['Enrollment eligibility','Validity date'],expiresAt}
 await go('#present/demo','STUDENT');await save('student-partner-consent')
 setup=true;await go('#account','STUDENT');await save('wallet-key-setup')
 await page.evaluate(async()=>{const req=indexedDB.open('keiwallet-device-keys',1);await new Promise(resolve=>{req.onsuccess=()=>{const tx=req.result.transaction('accounts','readwrite');tx.objectStore('accounts').put({publicKey:'demo'},'demo');tx.oncomplete=resolve}})})
 setup=false;await go('#account','STUDENT');await save('student-wallet');await save('header-template','header')
 await page.locator('.header-account summary').click()
 await save('student-account-menu','menu')
 for(const [label,name] of [['Student ID','student-id'],['Connected apps','student-connected-apps'],['History','student-history']]){await click(label);await save(name)}
 await go('#account','ADMIN');await save('university-dashboard')
 await page.locator('.header-account summary').click()
 await save('staff-account-menu','menu')
 await page.locator('.header-account summary').click()
 await page.locator('.student-row summary').first().click();await save('issuer-student-account-actions')
 await go('#account','ADMIN');await click('+ Add student');await save('issuer-student-registration')
 await go('#account','ADMIN');await click('Import CSV')
 await page.locator('input[type=file]').first().setInputFiles({name:'students.csv',mimeType:'text/csv',buffer:Buffer.from('Demo')})
 await click('Preview import');await save('roster-import-preview')
 await go('#account','ADMIN')
 for(const [label,name] of [['Issue certificate','issuer-issue-certificate'],['Issued certificates','issuer-issued-certificates'],['Explorer','blockchain-explorer'],['Analytics','university-analytics'],['Jobs','batch-jobs'],['Partners','partner-review'],['Staff','staff-accounts']]){
  await page.locator('.staff-nav').getByRole('button',{name:label,exact:true}).click()
  await pause()
  if(label==='Issue certificate'){
   await page.selectOption('#certificate-student','s0')
   await page.fill('[name=issueDate]','2026-09-01')
   await page.fill('[name=expirationDate]','2027-06-30')
  }
  if(label==='Jobs')await page.locator('.batch-proof summary').first().click()
  await save(name)
  if(label==='Issued certificates'){await click('Revoke certificate');await save('issuer-revoke-confirmation')}
  if(label==='Explorer'){await click('New proposal');await save('university-council')}
 }
 await go('#account','SYSTEM');await save('system-universities')
 await page.goto('https://keiwallet.test/standalone/index.html');await pause();await save('independent-verifier')
 }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1})
