export function downloadCsv(filename:string,headers:string[],rows:unknown[][]){
 const cell=(value:unknown)=>{let text=String(value??'');if(/^[=+\-@\t\r]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"'}
 downloadFile(filename, new Blob(['\uFEFF'+[headers,...rows].map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
}

export function downloadFile(filename: string, blob: Blob) {
 const url = URL.createObjectURL(blob), link = document.createElement('a')
 link.href = url
 link.download = filename
 link.click()
 setTimeout(() => URL.revokeObjectURL(url), 0)
}
