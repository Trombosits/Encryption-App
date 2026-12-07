/* Integration boundary. Replace this mock adapter with the team's crypto/Drive implementation.
   Never persist passwords, return real success only after authenticated encryption/upload or verified decryption.
   Demo does not read file bytes, derive keys, encrypt, upload, decrypt, or download user files. */
(() => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let connected = true;
  let sequence = 3;
  const files = [
    {id:'1', name:'Rekaman_Sidang_Skripsi_BAB_4_Final_revisi_dosen.mkv.enc', size:1288490188, date:'28 Nov 2026'},
    {id:'2', name:'Laporan_Praktikum_Keamanan_Jaringan_Kelompok_7.pdf.enc', size:8810000, date:'26 Nov 2026'},
    {id:'3', name:'DSC_2041.JPG.enc', size:3250000, date:'24 Nov 2026'}
  ];
  async function steps(items, onProgress) {
    for (const [percent, label] of items) { await wait(240); onProgress({percent,label}); }
  }
  window.driveAdapter = {
    isDemo:true,
    getAccount:() => ({connected, email:connected?'akun.demo@example.com':null}),
    async setConnection(value){ connected=Boolean(value); return this.getAccount(); },
    async listFiles(){ return connected?files.map(f=>({...f})):[]; },
    async encryptAndUpload({file,password,onProgress}) {
      if(!connected) throw new Error('Google Drive belum terhubung.');
      if(!file || !password) throw new Error('Lengkapi berkas dan password.');
      await steps([[8,'Menyiapkan berkas'],[22,'Derivasi kunci · Argon2id'],[42,'Enkripsi · AES-256-GCM'],[60,'Enkripsi · AES-256-GCM'],[76,'Mengunggah ke Google Drive'],[92,'Mengunggah ke Google Drive'],[100,'Simulasi selesai']],onProgress);
      const result={id:String(++sequence),name:file.name+'.enc',size:file.size,date:new Intl.DateTimeFormat('id-ID',{dateStyle:'medium'}).format(new Date()),simulated:true};
      files.unshift(result); return result;
    },
    async decrypt({source,file,password,onProgress}) {
      if(source==='drive'&&!connected) throw new Error('Google Drive belum terhubung.');
      if(!file || !password) throw new Error('Lengkapi berkas dan password.');
      await steps([[12,source==='drive'?'Mengambil berkas dari Drive':'Menyiapkan berkas lokal'],[30,'Derivasi kunci · Argon2id'],[50,'Dekripsi · AES-256-GCM'],[75,'Simulasi pemeriksaan autentikasi'],[100,'Simulasi selesai']],onProgress);
      return {name:file.name.replace(/\.enc$/i,''),simulated:true};
    },
    async downloadResult(){ throw new Error('Mode simulasi: belum ada berkas hasil dekripsi yang dapat diunduh.'); }
  };
})();
