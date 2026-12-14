/**
 * Prepara a foto escolhida no celular antes do envio e reduz em JPEG, para
 * ficar leve até em 3G. O servidor ainda reprocessa e apaga os metadados.
 * - quadrado=true (padrão, foto de perfil): recorta um quadrado no centro, lado x lado.
 * - quadrado=false (caixa de remédio): mantém a foto inteira, maior lado = lado.
 * Lança Error com mensagem em português se o navegador não conseguir ler a imagem.
 */
export async function prepararFoto(arquivo: File, lado = 512, quadrado = true): Promise<Blob> {
  if (!arquivo.type.startsWith("image/")) {
    throw new Error("Escolha um arquivo de imagem.");
  }
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new Error("Não consegui abrir essa foto. Tente uma imagem JPG ou PNG.");
    }
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    let origem: [number, number, number, number];
    let largura: number;
    let altura: number;
    if (quadrado) {
      const menor = Math.min(w, h);
      origem = [(w - menor) / 2, (h - menor) / 2, menor, menor];
      largura = altura = Math.min(lado, menor);
    } else {
      const escala = Math.min(1, lado / Math.max(w, h));
      origem = [0, 0, w, h];
      largura = Math.max(1, Math.round(w * escala));
      altura = Math.max(1, Math.round(h * escala));
    }
    const canvas = document.createElement("canvas");
    canvas.width = largura;
    canvas.height = altura;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Seu navegador não conseguiu preparar a foto.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, largura, altura);
    ctx.drawImage(img, ...origem, 0, 0, largura, altura);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
    if (!blob) throw new Error("Seu navegador não conseguiu preparar a foto.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
