-- Controle manual dos bilhetes não voados (crédito residual).
--
-- Nada aqui vem da consolidadora nem da tabela `reservas`. É uma planilha:
-- tudo é digitado por quem gerencia. Por isso `empresa` e `passageiro` são
-- texto solto e não relação — o crédito pode ser de uma empresa que nem é
-- cliente da plataforma, ou de um bilhete emitido antes do sistema existir.
--
-- Seguro rodar mais de uma vez.

create table if not exists bilhetes_nao_voados (
  id                 uuid        primary key default gen_random_uuid(),
  localizador        text        not null,
  passageiro         text        not null,
  empresa            text,
  companhia          text        check (companhia in ('Azul', 'Gol', 'Latam', 'Outra')),
  data_cancelamento  date,
  prazo_utilizacao   date,
  valor_residual     numeric(10, 2),
  status             text        not null default 'A usar'
                     check (status in ('A usar', 'Utilizado', 'Vencido')),
  observacao         text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- A tela ordena pelo prazo mais próximo primeiro; é a consulta que mais roda.
create index if not exists bilhetes_nao_voados_prazo_idx
  on bilhetes_nao_voados (prazo_utilizacao);

alter table bilhetes_nao_voados enable row level security;

-- Controle interno da agência: só o dono do sistema lê e mexe. Nenhuma
-- empresa cliente enxerga esta tabela.
drop policy if exists "Dono do sistema gerencia bilhetes nao voados" on bilhetes_nao_voados;
create policy "Dono do sistema gerencia bilhetes nao voados"
  on bilhetes_nao_voados for all
  to authenticated
  using      ((auth.jwt() ->> 'email') = 'corp@facilitapass.com.br')
  with check ((auth.jwt() ->> 'email') = 'corp@facilitapass.com.br');

-- Mantém updated_at correto sem depender de a tela lembrar de mandar.
create or replace function bilhetes_nao_voados_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists bilhetes_nao_voados_touch_trg on bilhetes_nao_voados;
create trigger bilhetes_nao_voados_touch_trg
  before update on bilhetes_nao_voados
  for each row execute function bilhetes_nao_voados_touch();
