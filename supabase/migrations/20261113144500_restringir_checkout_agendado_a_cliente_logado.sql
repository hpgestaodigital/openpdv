-- A versão v2 exige auth.uid() no fluxo base e deve ser chamada somente pelo
-- cliente autenticado. As funções de conciliação seguem acessíveis ao backend
-- pelo token aleatório do próprio pedido.
revoke execute on function openpdv.place_public_order_v2(text, jsonb) from public, anon;
grant execute on function openpdv.place_public_order_v2(text, jsonb) to authenticated;
