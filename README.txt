VERSÃO REAL SEM DEMO
- chave integrada do arquivo enviado pelo usuário
- usa API principal ao vivo
- se falhar, usa ESPN fallback
- se os dois falharem, retorna vazio

AJUSTES APLICADOS
- chave nova da API integrada via APISPORTS_KEY ou fallback interno
- estatísticas casadas por team.id
- casa melhor perdendo aplicada no backend
- visitante vivo, jogo morto e fake pressão filtrados no backend
- últimos 5 jogos por time adicionados na API principal
- fallback ESPN mantido
- histórico vazio no fallback não aparece como 0/5 no front
