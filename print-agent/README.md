# Agente de impressão do OpenPDV

Roda no computador ligado às impressoras. O PDV envia o texto somente para `127.0.0.1`; a chave nunca sai deste computador.

```powershell
$env:PRINT_AGENT_KEY="troque-por-uma-chave-longa"
$env:WINDOWS_PRINTER="Nome exato da impressora"
node .\print-agent\agent.mjs
```

Para impressora térmica em rede/ESC-POS, use `PRINTER_HOST` e opcionalmente `PRINTER_PORT=9100` no lugar de `WINDOWS_PRINTER`.

Por padrão, o agente aceita só o ambiente local (`http://localhost:5173` e `http://localhost:3000`). Para o seu domínio publicado, defina `PRINT_AGENT_ORIGINS` com as origens separadas por vírgula.

A via ESC/POS imprime a comanda de 42 colunas e interpreta a formatação criada no editor do PDV: `<b>`, `<big>`, `<small>`, `<center>`, `<right>`, `<line/>` e `<barcode>`. Também gera o código de barras Code 128 e respeita corte total, parcial ou sem corte. A impressão pelo spooler do Windows mantém o mesmo conteúdo textual; para formatação, código de barras e corte físico, prefira a conexão ESC/POS em rede.
