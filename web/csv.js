function lerTabelaCSV(texto) {
  const linhas = [];
  let linha = [], campo = "", entreAspas = false;
  const fimColuna = () => { linha.push(campo); campo = ""; };
  const fimLinha = () => {
    fimColuna();
    if (linha.some(Boolean)) linhas.push(linha);
    linha = [];
  };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"') {
      if (entreAspas && texto[i + 1] === '"') { campo += '"'; i++; }
      else entreAspas = !entreAspas;
    } else if (!entreAspas && c === ",") {
      fimColuna();
    } else if (!entreAspas && (c === "\n" || c === "\r")) {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      fimLinha();
    } else {
      campo += c;
    }
  }
  if (entreAspas) throw new Error("Há um campo CSV sem fechamento.");
  if (linha.length || campo) fimLinha();
  const [colunas, ...registros] = linhas;
  if (!colunas) return [];
  const numeros = new Set([
    "lat", "lon", "populacao_total", "populacao_65_mais", "pct_65_mais", "populacao_60_mais", "pct_60_mais",
    "escolas_total", "escolas_publicas", "escolas_privadas", "escolas_coord_exata",
    "escolas_publicas_sem_internet_alunos", "escolas_publicas_respostas_internet", "idhm",
    "pct_fora_escola_6_a_14_2022",
  ]);
  return registros.map(valores => Object.fromEntries(colunas.map((chave, i) => {
    const valor = valores[i] ?? "";
    return [chave, numeros.has(chave) ? (valor === "" ? null : Number(valor)) : valor];
  })));
}
