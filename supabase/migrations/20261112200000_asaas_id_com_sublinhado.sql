-- O Asaas (sandbox e produção) pode gerar IDs como "pay_0_m46lt0u51re7k5": aceita sublinhado no identificador.
do $$
declare d text; n text;
begin
  select pg_get_functiondef('openpdv.public_attach_asaas_payment(uuid,text,text,text)'::regprocedure) into d;
  n := replace(d, $a$'^pay_[A-Za-z0-9]{6,40}$'$a$, $b$'^pay_[A-Za-z0-9_]{6,60}$'$b$);
  if n = d then raise exception 'validação do ID Asaas não encontrada'; end if;
  execute n;
end $$;
