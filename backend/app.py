import os
import re
import time
import hashlib
import secrets
import threading
import warnings
from io import BytesIO
import jwt
from PIL import Image, ImageOps, UnidentifiedImageError
import logging
import pymysql
from pymysql.cursors import DictCursor
from dotenv import load_dotenv
from flask import Flask
from flask.json.provider import DefaultJSONProvider
from flask_cors import CORS
from functools import wraps
from datetime import datetime, date, timedelta, timezone
from urllib.parse import urlsplit, unquote, parse_qs
from zoneinfo import ZoneInfo
from flask import request, jsonify, send_file
from werkzeug.security import generate_password_hash, check_password_hash

import ia_service
import email_service
import medicamentos_service as meds
from relatorio_pdf import gerar_pdf_relatorio

load_dotenv()
DATABASE_URL = os.getenv("DATABASE_URL")
SECRET_KEY = os.environ.get("SECRET_KEY")
# "producao" endurece o app: exige SECRET_KEY e não libera localhost no CORS.
EM_PRODUCAO = os.environ.get("AMBIENTE", "").strip().lower() in ("producao", "production", "prod")

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("mediary")

if not DATABASE_URL:
    logger.warning("DATABASE_URL não definida. Configure a variável de ambiente antes de usar em produção.")

if not SECRET_KEY and EM_PRODUCAO:
    raise RuntimeError("SECRET_KEY é obrigatória com AMBIENTE=producao.")

if not SECRET_KEY:
    # Em desenvolvimento local, usamos uma chave fixa (não aleatória) para não travar o app
    # quando SECRET_KEY não está configurada. Precisa ser fixa — e não gerada com os.urandom() —
    # porque o servidor roda com múltiplos processos (gunicorn --workers 2): se cada processo
    # sorteasse sua própria chave, um token emitido por um worker seria rejeitado pelo outro,
    # causando erros 401 aleatórios e intermitentes mesmo para logins corretos.
    # Isso NUNCA deve acontecer em produção — sempre defina SECRET_KEY no seu .env.
    logger.warning(
        "SECRET_KEY não definida em variável de ambiente. Usando uma chave fixa de "
        "desenvolvimento (INSEGURA) — defina SECRET_KEY no .env antes de ir para produção."
    )
    import hashlib
    SECRET_KEY = hashlib.sha256(b"mediary-dev-fallback-key-do-not-use-in-production").hexdigest()

class _JSONProvider(DefaultJSONProvider):
    """Datas saem em ISO sem fuso ('2026-11-15T20:00:00'), que o navegador lê como
    hora local. O padrão do Flask ('Sun, 15 Nov 2026 20:00:00 GMT') fazia o
    navegador converter de GMT para o fuso do Brasil e mostrar 3 h a menos."""
    @staticmethod
    def default(o):
        if isinstance(o, datetime):
            return o.replace(tzinfo=None).isoformat(timespec="seconds")
        if isinstance(o, date):
            return o.isoformat()
        return DefaultJSONProvider.default(o)


app = Flask(__name__)
app.json = _JSONProvider(app)
app.config["SECRET_KEY"] = SECRET_KEY
# Limite do corpo das requisições (a maior é o envio da foto de perfil).
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024

# Mensagem genérica usada sempre que um erro interno não pode ser exposto ao usuário.
MSG_ERRO_INTERNO = "Ocorreu um erro inesperado. Tente novamente em instantes."
MSG_ERRO_BANCO = "Não foi possível completar a operação no momento. Tente novamente mais tarde."


def log_erro(contexto, excecao):
    """Loga o erro no servidor sem nunca expor detalhes internos ao cliente.
    Para erros do banco registramos só o tipo e o código: a mensagem do MySQL pode
    conter dados (ex.: "Duplicate entry 'fulano@email' ..."), que não vão para o log."""
    if isinstance(excecao, pymysql.MySQLError):
        codigo = excecao.args[0] if excecao.args else "?"
        logger.error("Erro em %s: %s (código MySQL %s)", contexto, type(excecao).__name__, codigo)
    else:
        logger.error("Erro em %s: %s: %s", contexto, type(excecao).__name__, str(excecao)[:300])


def validar_senha(senha: str):
    """Valida a força da senha. Retorna None se válida, ou uma mensagem de erro."""
    if not senha or len(senha) < 8:
        return "A senha deve ter pelo menos 8 caracteres"
    if not re.search(r"[A-Z]", senha):
        return "A senha deve conter pelo menos uma letra maiúscula"
    if not re.search(r"[a-z]", senha):
        return "A senha deve conter pelo menos uma letra minúscula"
    if not re.search(r"[0-9]", senha):
        return "A senha deve conter pelo menos um número"
    if not re.search(r"[^A-Za-z0-9]", senha):
        return "A senha deve conter pelo menos um caractere especial"
    return None

_frontend_url = os.environ.get("FRONTEND_URL", "")
_allowed_origins = [o.strip() for o in _frontend_url.split(",") if o.strip()]
if not EM_PRODUCAO:
    _allowed_origins += ["http://localhost", "http://localhost:80", "http://127.0.0.1",
                         "http://localhost:5173"]

CORS(
    app,
    resources={r"/api/*": {"origins": _allowed_origins}},
    supports_credentials=True,
    allow_headers=["Content-Type", "Authorization"],
    methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"]
)


# ── Tratamento genérico de erros ───────────────────────────────────────────────
# Rede de segurança: garante que nenhuma exceção não tratada vaze detalhes
# internos (stack trace, string de conexão, erro do driver do banco, etc.)
# para quem está usando a API.

@app.errorhandler(404)
def not_found(e):
    return jsonify({"error": "Recurso não encontrado"}), 404


@app.errorhandler(413)
def request_too_large(e):
    return jsonify({"error": "O arquivo é grande demais. Envie uma imagem de até 8 MB."}), 413


@app.errorhandler(405)
def method_not_allowed(e):
    return jsonify({"error": "Método não permitido"}), 405


@app.errorhandler(Exception)
def handle_uncaught_exception(e):
    from werkzeug.exceptions import HTTPException
    if isinstance(e, HTTPException):
        return jsonify({"error": e.description or "Erro na requisição"}), e.code
    log_erro("exceção não tratada", e)
    return jsonify({"error": MSG_ERRO_INTERNO}), 500

# ── DB (MySQL 8) ──────────────────────────────────────────────────────────────

def _config_banco(url=None, senha=None):
    """Lê DATABASE_URL no formato mysql://usuario:senha@host:3306/banco.

    * Caracteres especiais na senha devem vir codificados na URL (ex.: '@' -> %40,
      '/' -> %2F, '#' -> %23). Use urllib.parse.quote(senha, safe='').
    * Alternativa: deixe a senha fora da URL e defina DATABASE_PASSWORD, que tem
      prioridade e é usada sem nenhuma codificação.
    * Opcional: ?ssl_ca=/caminho/ca.pem na URL ou DATABASE_SSL_CA para exigir TLS
      (ex.: certificado da AWS RDS).
    """
    url = url if url is not None else (os.environ.get("DATABASE_URL") or "")
    partes = urlsplit(url)
    if partes.scheme not in ("mysql", "mysql+pymysql"):
        raise ValueError("DATABASE_URL deve começar com mysql://")
    query = parse_qs(partes.query)
    senha = senha if senha is not None else os.environ.get("DATABASE_PASSWORD")
    cfg = {
        "host": partes.hostname or "localhost",
        "port": partes.port or 3306,
        "user": unquote(partes.username or ""),
        "password": senha if senha else unquote(partes.password or ""),
        "database": unquote(partes.path.lstrip("/")),
        "charset": "utf8mb4",
        "collation": "utf8mb4_unicode_ci",
        "connect_timeout": 10,
        "autocommit": False,
        # A sessão usa UTC, como o Postgres do Supabase: NOW()/CURRENT_TIMESTAMP
        # gravam o mesmo horário de antes. O "dia" da cota da IA é calculado à parte,
        # em America/Sao_Paulo.
        "init_command": "SET time_zone = '+00:00'",
    }
    ca = (query.get("ssl_ca") or [None])[0] or os.environ.get("DATABASE_SSL_CA")
    if ca:
        cfg["ssl"] = {"ca": ca}
    return cfg


def get_db():
    return pymysql.connect(**_config_banco())


ERRO_MYSQL_COLUNA_DUPLICADA = 1060


def _coluna_existe(cursor, tabela, coluna):
    cursor.execute("""
        SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s AND COLUMN_NAME = %s
    """, (tabela, coluna))
    return cursor.fetchone() is not None


def _adicionar_coluna(cursor, tabela, coluna, definicao):
    """ALTER TABLE ... ADD COLUMN idempotente (o MySQL 8 não tem ADD COLUMN IF NOT EXISTS)."""
    if _coluna_existe(cursor, tabela, coluna):
        return
    try:
        cursor.execute(f"ALTER TABLE `{tabela}` ADD COLUMN `{coluna}` {definicao}")
    except pymysql.err.OperationalError as e:
        # Dois workers do gunicorn podem tentar ao mesmo tempo: o segundo recebe 1060.
        if e.args and e.args[0] == ERRO_MYSQL_COLUNA_DUPLICADA:
            return
        raise


_OPCOES_TABELA = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"


def init_db():
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(f"""
            CREATE TABLE IF NOT EXISTS Usuarios (
                id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                nome VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL,
                senha_hash VARCHAR(255) NOT NULL,
                criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_usuarios_email (email)
            ) {_OPCOES_TABELA}
        """)
        cursor.execute(f"""
            CREATE TABLE IF NOT EXISTS Sintomas (
                id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                usuario_id INT NOT NULL,
                tipo VARCHAR(100) NOT NULL,
                subtipo VARCHAR(100) NULL,
                descricao TEXT NULL,
                inicio DATETIME NOT NULL,
                fim DATETIME NULL,
                criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                KEY ix_sintomas_usuario_inicio (usuario_id, inicio),
                CONSTRAINT fk_sintomas_usuario FOREIGN KEY (usuario_id)
                    REFERENCES Usuarios(id) ON DELETE CASCADE
            ) {_OPCOES_TABELA}
        """)
        # ── IA ──
        # Consentimento do usuário para enviar os dados ao serviço de IA (NULL = não consentiu).
        _adicionar_coluna(cursor, "Usuarios", "ia_consentimento_em", "DATETIME NULL")
        # Versão do texto de consentimento aceito. Quando o que vai para a IA muda, a versão
        # sobe e a pessoa precisa aceitar de novo (NULL = aceitou uma versão antiga).
        _adicionar_coluna(cursor, "Usuarios", "ia_consentimento_versao", "SMALLINT NULL AFTER ia_consentimento_em")
        # Contador diário de uso da IA por usuário (limita custo e abuso). Não guarda conteúdo.
        cursor.execute(f"""
            CREATE TABLE IF NOT EXISTS IaUso (
                usuario_id INT NOT NULL,
                dia DATE NOT NULL,
                recurso VARCHAR(40) NOT NULL,
                total INT NOT NULL DEFAULT 0,
                PRIMARY KEY (usuario_id, dia, recurso),
                CONSTRAINT fk_iauso_usuario FOREIGN KEY (usuario_id)
                    REFERENCES Usuarios(id) ON DELETE CASCADE
            ) {_OPCOES_TABELA}
        """)
        # Foto de perfil (JPEG 256x256 já reprocessado pelo servidor, sem metadados).
        cursor.execute(f"""
            CREATE TABLE IF NOT EXISTS FotoPerfil (
                usuario_id INT NOT NULL PRIMARY KEY,
                imagem MEDIUMBLOB NOT NULL,
                atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                CONSTRAINT fk_foto_usuario FOREIGN KEY (usuario_id)
                    REFERENCES Usuarios(id) ON DELETE CASCADE
            ) {_OPCOES_TABELA}
        """)
        # Pedidos de "esqueci minha senha". Guarda só o SHA-256 do token (nunca o token).
        cursor.execute(f"""
            CREATE TABLE IF NOT EXISTS RedefinicaoSenha (
                id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                usuario_id INT NOT NULL,
                token_hash CHAR(64) NOT NULL,
                criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                expira_em DATETIME NOT NULL,
                usado_em DATETIME NULL,
                UNIQUE KEY uq_redefinicao_token (token_hash),
                KEY ix_redefinicao_usuario (usuario_id, criado_em),
                CONSTRAINT fk_redefinicao_usuario FOREIGN KEY (usuario_id)
                    REFERENCES Usuarios(id) ON DELETE CASCADE
            ) {_OPCOES_TABELA}
        """)
        # ── Agenda de remédios ──
        # horarios = "08:00,20:00"; dias_semana = "0,2,4" (0 = segunda; vazio = todos os dias).
        cursor.execute(f"""
            CREATE TABLE IF NOT EXISTS Medicamentos (
                id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                usuario_id INT NOT NULL,
                nome VARCHAR(120) NOT NULL,
                principio_ativo VARCHAR(160) NULL,
                concentracao VARCHAR(60) NULL,
                forma VARCHAR(20) NULL,
                dose VARCHAR(60) NOT NULL,
                horarios VARCHAR(120) NOT NULL,
                dias_semana VARCHAR(20) NOT NULL DEFAULT '',
                data_inicio DATE NOT NULL,
                data_fim DATE NULL,
                observacoes TEXT NULL,
                codigo_barras VARCHAR(14) NULL,
                ativo TINYINT(1) NOT NULL DEFAULT 1,
                criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                KEY ix_medicamentos_usuario (usuario_id, ativo),
                CONSTRAINT fk_medicamentos_usuario FOREIGN KEY (usuario_id)
                    REFERENCES Usuarios(id) ON DELETE CASCADE
            ) {_OPCOES_TABELA}
        """)
        # Foto do remédio (JPEG reprocessado pelo servidor, sem metadados).
        cursor.execute(f"""
            CREATE TABLE IF NOT EXISTS FotoMedicamento (
                medicamento_id INT NOT NULL PRIMARY KEY,
                imagem MEDIUMBLOB NOT NULL,
                atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                CONSTRAINT fk_fotomed_medicamento FOREIGN KEY (medicamento_id)
                    REFERENCES Medicamentos(id) ON DELETE CASCADE
            ) {_OPCOES_TABELA}
        """)
        # Cada dose marcada como tomada ou pulada (uma linha por remédio, dia e horário).
        cursor.execute(f"""
            CREATE TABLE IF NOT EXISTS TomadaMedicamento (
                id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                medicamento_id INT NOT NULL,
                data DATE NOT NULL,
                horario CHAR(5) NOT NULL,
                status VARCHAR(10) NOT NULL,
                registrado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uq_tomada (medicamento_id, data, horario),
                KEY ix_tomada_data (data),
                CONSTRAINT fk_tomada_medicamento FOREIGN KEY (medicamento_id)
                    REFERENCES Medicamentos(id) ON DELETE CASCADE
            ) {_OPCOES_TABELA}
        """)
        # "agendado" (tratamento com horários) ou "dose_unica" (registrada na hora, pela caixa).
        _adicionar_coluna(cursor, "Medicamentos", "uso",
                          "VARCHAR(16) NOT NULL DEFAULT 'agendado' AFTER ativo")
        _adicionar_coluna(cursor, "Medicamentos", "cor", "VARCHAR(12) NULL AFTER uso")
        # Motivo de uma dose avulsa (ex.: "dor de cabeça"). Texto curto, opcional.
        _adicionar_coluna(cursor, "TomadaMedicamento", "observacao", "VARCHAR(200) NULL AFTER status")
        # Para que o remédio serve, em poucas palavras (lido pela IA ou digitado).
        _adicionar_coluna(cursor, "Medicamentos", "indicacao", "VARCHAR(160) NULL AFTER principio_ativo")
        # Nome antigo do tipo de uso (versão anterior do app).
        cursor.execute("UPDATE Medicamentos SET uso = 'dose_unica' WHERE uso = 'quando_precisar'")
        conn.commit()
    finally:
        conn.close()


def _init_db_com_tentativas(tentativas=5, espera=3):
    """O banco pode ainda estar subindo (docker compose, reinício da instância)."""
    for n in range(1, tentativas + 1):
        try:
            init_db()
            return True
        except Exception as e:
            log_erro(f"init_db (tentativa {n}/{tentativas})", e)
            if n < tentativas:
                time.sleep(espera)
    return False


if DATABASE_URL and os.environ.get("MEDIARY_PULAR_INIT_DB") != "1":
    _init_db_com_tentativas()

# ── JWT helpers ───────────────────────────────────────────────────────────────

def create_token(usuario_id, nome):
    payload = {
        "usuario_id": usuario_id,
        "nome": nome,
        "exp": datetime.now(timezone.utc) + timedelta(days=30)
    }
    return jwt.encode(payload, SECRET_KEY, algorithm="HS256")

def get_current_user():
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return None
    token = auth.split(" ", 1)[1]
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        return None
    except jwt.InvalidTokenError:
        return None

def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        user = get_current_user()
        if not user:
            return jsonify({"error": "Não autorizado"}), 401
        request.current_user = user
        return f(*args, **kwargs)
    return decorated

# ── Auth ──────────────────────────────────────────────────────────────────────

@app.route("/api/me", methods=["GET"])
@login_required
def me():
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute("""SELECT u.id, u.nome, u.email, (f.usuario_id IS NOT NULL) AS tem_foto
                          FROM Usuarios u LEFT JOIN FotoPerfil f ON f.usuario_id = u.id
                          WHERE u.id = %s""",
                       (request.current_user["usuario_id"],))
        row = cursor.fetchone()
        conn.close()
        if row:
            return jsonify({"id": row["id"], "nome": row["nome"], "email": row["email"],
                            "tem_foto": bool(row["tem_foto"])})
        return jsonify({"error": "Usuário não encontrado"}), 404
    except Exception as e:
        log_erro("me", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


@app.route("/api/login", methods=["POST"])
def login():
    data = request.json or {}
    email = data.get("email", "").strip().lower()
    senha = data.get("senha", "")
    if not email or not senha:
        return jsonify({"error": "Informe e-mail e senha"}), 400
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute("SELECT id, nome, email, senha_hash FROM Usuarios WHERE email = %s", (email,))
        row = cursor.fetchone()
        conn.close()
        if row and check_password_hash(row["senha_hash"], senha):
            token = create_token(row["id"], row["nome"])
            return jsonify({
                "message": "Login realizado com sucesso",
                "token": token,
                "user": {"id": row["id"], "nome": row["nome"], "email": row["email"]}
            })
        return jsonify({"error": "E-mail ou senha incorretos"}), 401
    except Exception as e:
        log_erro("login", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


@app.route("/api/cadastro", methods=["POST"])
def cadastro():
    data = request.json or {}
    nome  = data.get("nome", "").strip()
    email = data.get("email", "").strip().lower()
    senha = data.get("senha", "")
    if not nome or not email or not senha:
        return jsonify({"error": "Preencha todos os campos"}), 400
    erro_senha = validar_senha(senha)
    if erro_senha:
        return jsonify({"error": erro_senha}), 400
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute("INSERT INTO Usuarios (nome, email, senha_hash) VALUES (%s, %s, %s)",
                       (nome, email, generate_password_hash(senha)))
        conn.commit()
        conn.close()
        return jsonify({"message": "Conta criada com sucesso!"}), 201
    except pymysql.err.IntegrityError:
        return jsonify({"error": "E-mail já cadastrado"}), 400
    except Exception as e:
        log_erro("cadastro", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


@app.route("/api/usuario", methods=["PUT"])
@login_required
def update_usuario():
    data = request.json or {}
    nome = (data.get("nome") or "").strip()
    # Mesmo tratamento do cadastro/login: sem isso, quem trocava o e-mail para
    # "Fulano@X.com" não conseguia mais entrar (o login procura em minúsculas).
    email = (data.get("email") or "").strip().lower()
    if not nome or not email:
        return jsonify({"error": "Nome e e-mail são obrigatórios"}), 400
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute("UPDATE Usuarios SET nome=%s, email=%s WHERE id=%s",
                       (nome, email, request.current_user["usuario_id"]))
        conn.commit()
        conn.close()
        return jsonify({"message": "Perfil atualizado com sucesso", "nome": nome, "email": email})
    except pymysql.err.IntegrityError:
        return jsonify({"error": "Este e-mail já está em uso por outro usuário"}), 400
    except Exception as e:
        log_erro("update_usuario", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


@app.route("/api/usuario/senha", methods=["PUT"])
@login_required
def update_senha():
    data = request.json or {}
    senha_atual = data.get("senha_atual")
    senha_nova = data.get("senha_nova")
    if not senha_atual or not senha_nova:
        return jsonify({"error": "Preencha todos os campos"}), 400
    erro_senha = validar_senha(senha_nova)
    if erro_senha:
        return jsonify({"error": erro_senha}), 400
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute("SELECT senha_hash FROM Usuarios WHERE id = %s",
                       (request.current_user["usuario_id"],))
        row = cursor.fetchone()
        if row and check_password_hash(row["senha_hash"], senha_atual):
            cursor.execute("UPDATE Usuarios SET senha_hash=%s WHERE id=%s",
                           (generate_password_hash(senha_nova), request.current_user["usuario_id"]))
            conn.commit()
            conn.close()
            return jsonify({"message": "Senha atualizada com sucesso"})
        conn.close()
        return jsonify({"error": "Senha atual incorreta"}), 401
    except Exception as e:
        log_erro("update_senha", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


# ── Esqueci minha senha ───────────────────────────────────────────────────────

REDEFINICAO_MINUTOS = 30
REDEFINICAO_MAX_POR_HORA = 3
MSG_REDEFINICAO_PEDIDA = ("Se houver uma conta com esse e-mail, enviamos um link para criar uma nova senha. "
                          "Confira a caixa de entrada e o spam.")
MSG_LINK_INVALIDO = "Este link é inválido ou expirou. Peça um novo em \"Esqueci minha senha\"."


def _hash_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _url_do_app():
    """Endereço público do site, para montar o link do e-mail."""
    url = (os.environ.get("APP_URL") or "").strip()
    if not url:
        url = next((o for o in _allowed_origins if o.startswith("https://")), "") or \
              (_allowed_origins[0] if _allowed_origins else "http://localhost")
    return url.rstrip("/")


def _em_segundo_plano(funcao, *args):
    """Envia o e-mail sem segurar a resposta: assim o tempo de resposta não revela
    se o e-mail existe ou não."""
    threading.Thread(target=funcao, args=args, daemon=True).start()


def _enviar_email_redefinicao(email, nome, link):
    try:
        email_service.enviar_redefinicao_senha(email, nome, link, REDEFINICAO_MINUTOS)
    except Exception as e:
        log_erro("envio do e-mail de redefinição", e)


@app.route("/api/senha/esqueci", methods=["POST"])
def api_esqueci_senha():
    """Sempre responde a mesma coisa, exista ou não a conta (não revela quem é usuário)."""
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower() if isinstance(data.get("email"), str) else ""
    if not email or "@" not in email or len(email) > 255:
        return jsonify({"error": "Informe um e-mail válido."}), 400
    try:
        conn = get_db()
        try:
            cursor = conn.cursor(DictCursor)
            cursor.execute("SELECT id, nome, email FROM Usuarios WHERE email = %s", (email,))
            usuario = cursor.fetchone()
            if usuario:
                cursor.execute("""SELECT COUNT(*) AS n FROM RedefinicaoSenha
                                  WHERE usuario_id = %s AND criado_em > UTC_TIMESTAMP() - INTERVAL 1 HOUR""",
                               (usuario["id"],))
                if cursor.fetchone()["n"] < REDEFINICAO_MAX_POR_HORA:
                    token = secrets.token_urlsafe(32)
                    # Um pedido novo invalida os anteriores ainda não usados.
                    cursor.execute("""UPDATE RedefinicaoSenha SET usado_em = UTC_TIMESTAMP()
                                      WHERE usuario_id = %s AND usado_em IS NULL""", (usuario["id"],))
                    cursor.execute("""INSERT INTO RedefinicaoSenha (usuario_id, token_hash, expira_em)
                                      VALUES (%s, %s, UTC_TIMESTAMP() + INTERVAL %s MINUTE)""",
                                   (usuario["id"], _hash_token(token), REDEFINICAO_MINUTOS))
                    conn.commit()
                    link = f"{_url_do_app()}/redefinir-senha?token={token}"
                    _em_segundo_plano(_enviar_email_redefinicao, usuario["email"], usuario["nome"], link)
        finally:
            conn.close()
    except Exception as e:
        log_erro("api_esqueci_senha", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    return jsonify({"message": MSG_REDEFINICAO_PEDIDA})


@app.route("/api/senha/redefinir", methods=["POST"])
def api_redefinir_senha():
    data = request.get_json(silent=True) or {}
    token = data.get("token")
    senha_nova = data.get("senha_nova")
    if not isinstance(token, str) or not (20 <= len(token) <= 200):
        return jsonify({"error": MSG_LINK_INVALIDO}), 400
    if not isinstance(senha_nova, str):
        return jsonify({"error": "Informe a nova senha."}), 400
    erro_senha = validar_senha(senha_nova)
    if erro_senha:
        return jsonify({"error": erro_senha}), 400
    try:
        conn = get_db()
        try:
            cursor = conn.cursor(DictCursor)
            # FOR UPDATE: dois cliques simultâneos no mesmo link não usam o token duas vezes.
            cursor.execute("""SELECT id, usuario_id FROM RedefinicaoSenha
                              WHERE token_hash = %s AND usado_em IS NULL AND expira_em > UTC_TIMESTAMP()
                              FOR UPDATE""", (_hash_token(token),))
            pedido = cursor.fetchone()
            if not pedido:
                conn.rollback()
                return jsonify({"error": MSG_LINK_INVALIDO}), 400
            cursor.execute("UPDATE Usuarios SET senha_hash = %s WHERE id = %s",
                           (generate_password_hash(senha_nova), pedido["usuario_id"]))
            cursor.execute("""UPDATE RedefinicaoSenha SET usado_em = UTC_TIMESTAMP()
                              WHERE usuario_id = %s AND usado_em IS NULL""", (pedido["usuario_id"],))
            conn.commit()
        finally:
            conn.close()
    except Exception as e:
        log_erro("api_redefinir_senha", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    return jsonify({"message": "Senha alterada. Entre com a nova senha."})


# ── Foto de perfil ────────────────────────────────────────────────────────────

FOTO_LADO = 256
FOTO_FORMATOS = {"JPEG", "PNG", "WEBP"}
MSG_FOTO_INVALIDA = "Não consegui ler essa imagem. Envie uma foto JPG, PNG ou WEBP."


def processar_foto(dados, lado=FOTO_LADO, quadrado=True):
    """Valida e normaliza a foto: só JPEG/PNG/WEBP, gira conforme o EXIF e regrava em
    JPEG. quadrado=True recorta no centro (lado x lado); quadrado=False só reduz para
    caber em lado x lado, sem cortar (para a caixa do remédio continuar legível).
    Regravar apaga todos os metadados (inclusive a localização GPS da câmera).
    Lança ValueError se inválida."""
    if not dados:
        raise ValueError("Escolha uma foto.")
    try:
        with warnings.catch_warnings():
            # Imagens gigantes (ex.: "bomba de descompressão") viram erro, não travam o servidor.
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            Image.MAX_IMAGE_PIXELS = 40_000_000
            with Image.open(BytesIO(dados)) as teste:
                if teste.format not in FOTO_FORMATOS:
                    raise ValueError(MSG_FOTO_INVALIDA)
                teste.verify()
            with Image.open(BytesIO(dados)) as img:
                img = ImageOps.exif_transpose(img)
                if img.mode in ("RGBA", "LA", "P"):
                    img = img.convert("RGBA")
                    fundo = Image.new("RGB", img.size, (255, 255, 255))
                    fundo.paste(img, mask=img.getchannel("A"))
                    img = fundo
                else:
                    img = img.convert("RGB")
                if quadrado:
                    img = ImageOps.fit(img, (lado, lado), Image.Resampling.LANCZOS)
                else:
                    img.thumbnail((lado, lado), Image.Resampling.LANCZOS)
                saida = BytesIO()
                img.save(saida, format="JPEG", quality=88 if not quadrado else 85, optimize=True)
                return saida.getvalue()
    except ValueError:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, Image.DecompressionBombWarning,
            OSError, SyntaxError) as e:
        raise ValueError(MSG_FOTO_INVALIDA) from e


@app.route("/api/usuario/foto", methods=["GET", "PUT", "DELETE"])
@login_required
def api_foto_perfil():
    uid = request.current_user["usuario_id"]
    if request.method == "PUT":
        arquivo = request.files.get("foto")
        try:
            jpeg = processar_foto(arquivo.read() if arquivo else b"")
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
        try:
            conn = get_db()
            try:
                cursor = conn.cursor()
                cursor.execute("""INSERT INTO FotoPerfil (usuario_id, imagem) VALUES (%s, %s)
                                  ON DUPLICATE KEY UPDATE imagem = VALUES(imagem)""", (uid, jpeg))
                conn.commit()
            finally:
                conn.close()
        except Exception as e:
            log_erro("api_foto_perfil (PUT)", e)
            return jsonify({"error": MSG_ERRO_BANCO}), 500
        return jsonify({"message": "Foto atualizada!", "tem_foto": True})

    try:
        conn = get_db()
        try:
            cursor = conn.cursor()
            if request.method == "DELETE":
                cursor.execute("DELETE FROM FotoPerfil WHERE usuario_id = %s", (uid,))
                conn.commit()
                return jsonify({"message": "Foto removida.", "tem_foto": False})
            cursor.execute("SELECT imagem FROM FotoPerfil WHERE usuario_id = %s", (uid,))
            row = cursor.fetchone()
        finally:
            conn.close()
    except Exception as e:
        log_erro(f"api_foto_perfil ({request.method})", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if not row:
        return jsonify({"error": "Sem foto de perfil."}), 404
    resposta = send_file(BytesIO(row[0]), mimetype="image/jpeg")
    # Foto é dado pessoal: nada de cache compartilhado.
    resposta.headers["Cache-Control"] = "private, no-store"
    return resposta


@app.route("/api/logout")
def logout():
    return jsonify({"message": "Logout realizado com sucesso"})


# ── Sintomas ──────────────────────────────────────────────────────────────────

def _intervalo_mes(ano, mes):
    """[primeiro dia do mês, primeiro dia do mês seguinte) como datetime."""
    inicio = datetime(ano, mes, 1)
    fim = datetime(ano + 1, 1, 1) if mes == 12 else datetime(ano, mes + 1, 1)
    return inicio, fim


def _ano_mes_validos(ano, mes):
    return 1900 <= ano <= 9999 and 1 <= mes <= 12


def _parse_data_hora(valor):
    """Aceita 'AAAA-MM-DD HH:MM[:SS]' (formato do app) ou ISO 8601 com 'T' (e 'Z' ou
    fuso opcionais). Devolve datetime SEM fuso, guardando a hora exatamente como veio,
    igual o Postgres fazia numa coluna TIMESTAMP (ele ignorava o fuso do texto).
    Lança ValueError se o formato for inválido."""
    if isinstance(valor, datetime):
        return valor.replace(tzinfo=None)
    if not isinstance(valor, str) or not valor.strip():
        raise ValueError("data vazia")
    v = valor.strip()
    if "T" in v:
        return datetime.fromisoformat(v.replace("Z", "+00:00")).replace(tzinfo=None, microsecond=0)
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(v, fmt)
        except ValueError:
            continue
    raise ValueError("formato inválido")


@app.route("/api/sintomas/calendario")
@login_required
def api_calendario_info():
    try:
        ano = int(request.args.get("ano", date.today().year))
        mes = int(request.args.get("mes", date.today().month))
    except ValueError:
        return jsonify({"error": "Mês ou ano inválido"}), 400
    if not _ano_mes_validos(ano, mes):
        return jsonify({"error": "Mês ou ano inválido"}), 400
    ini_mes, prox_mes = _intervalo_mes(ano, mes)
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        # Mesma regra de antes (TO_CHAR(inicio,'YYYY-MM') <= mês e fim >= mês),
        # escrita com intervalos para usar o índice (usuario_id, inicio).
        cursor.execute("""
            SELECT inicio, fim FROM Sintomas
            WHERE usuario_id = %s
            AND inicio < %s
            AND (fim IS NULL OR fim >= %s)
        """, (request.current_user["usuario_id"], prox_mes, ini_mes))
        rows = cursor.fetchall()
        conn.close()
        calendario = {}
        for row in rows:
            ini_dt = row["inicio"].date()
            fim_dt = row["fim"].date() if row["fim"] else ini_dt
            curr = max(ini_dt, ini_mes.date())
            while curr <= fim_dt and curr < prox_mes.date():
                d_str = curr.strftime("%Y-%m-%d")
                calendario[d_str] = calendario.get(d_str, 0) + 1
                curr += timedelta(days=1)
        return jsonify(calendario)
    except Exception as e:
        log_erro("api_calendario_info", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


@app.route("/api/sintomas/dia")
@login_required
def api_sintomas_dia():
    data_sel = request.args.get("data")
    if not data_sel:
        return jsonify({"error": "Data não informada"}), 400
    try:
        dia = datetime.strptime(data_sel.strip(), "%Y-%m-%d")
    except ValueError:
        return jsonify({"error": "Data inválida. Use o formato AAAA-MM-DD."}), 400
    dia_seguinte = dia + timedelta(days=1)
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute("""
            SELECT id, tipo, subtipo, descricao, inicio, fim FROM Sintomas
            WHERE usuario_id = %s
            AND ((fim IS NULL AND inicio >= %s AND inicio < %s)
                OR (fim IS NOT NULL AND inicio < %s AND fim >= %s))
            ORDER BY inicio
        """, (request.current_user["usuario_id"], dia, dia_seguinte, dia_seguinte, dia))
        sintomas = cursor.fetchall()
        conn.close()
        return jsonify(sintomas)
    except Exception as e:
        log_erro("api_sintomas_dia", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


@app.route("/api/sintomas", methods=["POST"])
@login_required
def api_adicionar_sintoma():
    data = request.json or {}
    tipo      = data.get("tipo", "")
    subtipo   = data.get("subtipo")
    descricao = data.get("descricao")
    inicio    = data.get("inicio")
    fim       = data.get("fim")
    if not tipo or not inicio:
        return jsonify({"error": "Tipo e início são obrigatórios"}), 400
    try:
        agora = datetime.now()
        um_ano_atras = agora - timedelta(days=365)
        try:
            ini_dt = _parse_data_hora(inicio)
        except ValueError:
            return jsonify({"error": "Formato de data de início inválido"}), 400
        if ini_dt > agora + timedelta(minutes=5):
            return jsonify({"error": "A data de início não pode ser futura"}), 400
        if ini_dt < um_ano_atras:
            return jsonify({"error": "O registro é limitado a no máximo 1 ano atrás"}), 400
        fim_dt = None
        if fim:
            try:
                fim_dt = _parse_data_hora(fim)
            except ValueError:
                return jsonify({"error": "Formato de data de fim inválido"}), 400
            if fim_dt < ini_dt:
                return jsonify({"error": "A data de término não pode ser anterior à de início"}), 400
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute(
            "INSERT INTO Sintomas (usuario_id, tipo, subtipo, descricao, inicio, fim) VALUES (%s, %s, %s, %s, %s, %s)",
            (request.current_user["usuario_id"], tipo, subtipo, descricao, ini_dt, fim_dt))
        novo_id = cursor.lastrowid
        conn.commit()
        conn.close()
        return jsonify({"message": "Sintoma adicionado com sucesso", "id": novo_id}), 201
    except Exception as e:
        log_erro("api_adicionar_sintoma", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


@app.route("/api/sintomas/<int:sintoma_id>", methods=["PUT", "DELETE"])
@login_required
def api_sintoma_detail(sintoma_id):
    uid = request.current_user["usuario_id"]
    if request.method == "DELETE":
        try:
            conn = get_db()
            cursor = conn.cursor(DictCursor)
            cursor.execute("DELETE FROM Sintomas WHERE id=%s AND usuario_id=%s", (sintoma_id, uid))
            excluido = cursor.rowcount > 0
            conn.commit()
            conn.close()
            if not excluido:
                return jsonify({"error": "Sintoma não encontrado"}), 404
            return jsonify({"message": "Sintoma excluído"})
        except Exception as e:
            log_erro("api_sintoma_detail (DELETE)", e)
            return jsonify({"error": MSG_ERRO_BANCO}), 500
    data = request.json or {}
    conn = None
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute("SELECT * FROM Sintomas WHERE id=%s AND usuario_id=%s", (sintoma_id, uid))
        sintoma_atual = cursor.fetchone()
        if not sintoma_atual:
            return jsonify({"error": "Sintoma não encontrado"}), 404
        tipo      = data.get("tipo") or sintoma_atual["tipo"]
        subtipo   = data.get("subtipo", sintoma_atual["subtipo"])
        descricao = data.get("descricao", sintoma_atual["descricao"])
        try:
            inicio = _parse_data_hora(data.get("inicio") or sintoma_atual["inicio"])
        except ValueError:
            return jsonify({"error": "Formato de data de início inválido"}), 400
        fim = data.get("fim", sintoma_atual["fim"])
        try:
            fim = _parse_data_hora(fim) if fim else None
        except ValueError:
            return jsonify({"error": "Formato de data de fim inválido"}), 400
        if fim and fim < inicio:
            return jsonify({"error": "A data de término não pode ser anterior à de início"}), 400
        cursor.execute("""UPDATE Sintomas SET tipo=%s, subtipo=%s, descricao=%s,
                         inicio=%s, fim=%s, atualizado_em=CURRENT_TIMESTAMP
                         WHERE id=%s AND usuario_id=%s""",
                       (tipo, subtipo, descricao, inicio, fim, sintoma_id, uid))
        conn.commit()
        return jsonify({"message": "Sintoma atualizado"})
    except Exception as e:
        log_erro("api_sintoma_detail (PUT)", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    finally:
        if conn is not None:
            conn.close()


@app.route("/api/sintomas/mes/<int:ano>/<int:mes>")
@login_required
def api_sintomas_mes(ano, mes):
    if not _ano_mes_validos(ano, mes):
        return jsonify({"error": "Mês ou ano inválido"}), 400
    ini_mes, prox_mes = _intervalo_mes(ano, mes)
    try:
        conn = get_db()
        cursor = conn.cursor(DictCursor)
        cursor.execute("""
            SELECT id, tipo, subtipo, descricao, inicio, fim FROM Sintomas
            WHERE usuario_id = %s
            AND inicio < %s
            AND (fim IS NULL OR fim >= %s)
            ORDER BY inicio
        """, (request.current_user["usuario_id"], prox_mes, ini_mes))
        # Antes: dict(zip(colunas, row)) sobre um RealDictRow devolvia {"id": "id", ...}.
        data = cursor.fetchall()
        conn.close()
        return jsonify(data)
    except Exception as e:
        log_erro("api_sintomas_mes", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


# ── Relatório em PDF ──────────────────────────────────────────────────────────

def parse_data_param(valor):
    """'AAAA-MM-DD' -> date; vazio -> None; inválido -> ValueError."""
    if not valor:
        return None
    return datetime.strptime(str(valor).strip(), "%Y-%m-%d").date()


def buscar_sintomas_usuario(uid, data_inicio=None, data_fim=None, limite=5000):
    """Dados do usuário e seus sintomas em ordem cronológica.
    Sempre filtra por usuario_id: ninguém acessa registros de outro usuário."""
    conn = get_db()
    try:
        cursor = conn.cursor(DictCursor)
        cursor.execute("SELECT nome, email FROM Usuarios WHERE id = %s", (uid,))
        usuario = cursor.fetchone()
        if not usuario:
            return None, []
        query = "SELECT id, tipo, subtipo, descricao, inicio, fim FROM Sintomas WHERE usuario_id = %s"
        params = [uid]
        if data_inicio:
            query += " AND inicio >= %s"
            params.append(data_inicio)
        if data_fim:
            query += " AND inicio < %s"
            params.append(data_fim + timedelta(days=1))
        query += " ORDER BY inicio LIMIT %s"
        params.append(limite)
        cursor.execute(query, tuple(params))
        return usuario, cursor.fetchall()
    finally:
        conn.close()


def buscar_remedios_tomados(uid, data_inicio=None, data_fim=None, limite=3000):
    """Doses marcadas como tomadas no período (para o PDF), em ordem cronológica.
    Só do próprio usuário; doses puladas não entram."""
    conn = get_db()
    try:
        cursor = conn.cursor(DictCursor)
        query = """SELECT t.data, t.horario, t.observacao, m.nome, m.concentracao, m.dose, m.uso
                   FROM TomadaMedicamento t JOIN Medicamentos m ON m.id = t.medicamento_id
                   WHERE m.usuario_id = %s AND t.status = 'tomado'"""
        params = [uid]
        if data_inicio:
            query += " AND t.data >= %s"
            params.append(data_inicio)
        if data_fim:
            query += " AND t.data <= %s"
            params.append(data_fim)
        query += " ORDER BY t.data, t.horario LIMIT %s"
        params.append(limite)
        cursor.execute(query, tuple(params))
        return cursor.fetchall()
    finally:
        conn.close()


def _enviar_pdf(buffer):
    nome_arquivo = f"mediary_relatorio_{datetime.now().strftime('%Y%m%d_%H%M')}.pdf"
    return send_file(buffer, mimetype="application/pdf", as_attachment=True, download_name=nome_arquivo)


def _periodo_da_requisicao(origem):
    """Lê data_inicio/data_fim (AAAA-MM-DD) de args ou JSON. Retorna (inicio, fim) como date/None."""
    return parse_data_param(origem.get("data_inicio")), parse_data_param(origem.get("data_fim"))


MSG_DATA_INVALIDA = "Data inválida. Use o formato AAAA-MM-DD."


@app.route("/api/sintomas/relatorio/pdf")
@login_required
def api_relatorio_pdf():
    """PDF com os sintomas do usuário autenticado (sem IA)."""
    uid = request.current_user["usuario_id"]
    try:
        data_inicio, data_fim = _periodo_da_requisicao(request.args)
    except ValueError:
        return jsonify({"error": MSG_DATA_INVALIDA}), 400

    try:
        usuario, sintomas = buscar_sintomas_usuario(uid, data_inicio, data_fim)
        remedios = buscar_remedios_tomados(uid, data_inicio, data_fim)
    except Exception as e:
        log_erro("api_relatorio_pdf (consulta)", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if not usuario:
        return jsonify({"error": "Usuário não encontrado"}), 404

    try:
        pdf = gerar_pdf_relatorio(usuario, sintomas,
                                  data_inicio.isoformat() if data_inicio else None,
                                  data_fim.isoformat() if data_fim else None, remedios=remedios)
    except Exception as e:
        log_erro("api_relatorio_pdf (geração do PDF)", e)
        return jsonify({"error": "Não foi possível gerar o relatório em PDF no momento."}), 500
    return _enviar_pdf(pdf)


# ── IA: consentimento, limite diário e rotas ──────────────────────────────────

def _limite_ia(nome_env, padrao):
    try:
        return int(os.environ.get(nome_env, padrao))
    except ValueError:
        return padrao


# Sobe quando o texto do consentimento muda o que é enviado à IA.
# 2 = o resumo para a consulta passa a enviar também os remédios tomados.
VERSAO_CONSENTIMENTO_IA = 2


def usuario_consentiu_ia(uid):
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT ia_consentimento_em, ia_consentimento_versao FROM Usuarios WHERE id = %s",
                       (uid,))
        row = cursor.fetchone()
        return bool(row and row[0] and (row[1] or 0) >= VERSAO_CONSENTIMENTO_IA)
    finally:
        conn.close()


FUSO_COTA_IA = ZoneInfo("America/Sao_Paulo")


def dia_local_cota(agora_utc=None):
    """Dia da cota da IA no fuso de São Paulo (vira à meia-noite de Brasília).
    Calculado em Python para não depender das tabelas de fuso do MySQL."""
    agora_utc = agora_utc or datetime.now(ZoneInfo("UTC"))
    return agora_utc.astimezone(FUSO_COTA_IA).date()


def reservar_uso_ia(uid, recurso, limite, dia=None):
    """Conta +1 uso no dia, de forma atômica. Devolve o dia reservado (date) ou None
    se o limite diário já foi atingido.

    Um único INSERT ... ON DUPLICATE KEY UPDATE trava a linha (usuario_id, dia,
    recurso) no InnoDB, então duas requisições simultâneas nunca passam do limite.
    O 'rowcount' diz o que aconteceu (sem a flag CLIENT.FOUND_ROWS, que o PyMySQL
    não liga): 1 = linha criada, 2 = total incrementado, 0 = já estava no limite.
    """
    if limite <= 0:
        return None
    dia = dia or dia_local_cota()
    conn = get_db()
    try:
        cursor = conn.cursor()
        afetadas = cursor.execute("""
            INSERT INTO IaUso (usuario_id, dia, recurso, total)
            VALUES (%s, %s, %s, 1)
            ON DUPLICATE KEY UPDATE total = IF(total < %s, total + 1, total)
        """, (uid, dia, recurso, limite))
        conn.commit()
        return dia if afetadas in (1, 2) else None
    finally:
        conn.close()


def liberar_uso_ia(uid, recurso, dia=None):
    """Devolve o uso reservado quando a falha foi nossa (a IA não respondeu).
    Usa o mesmo dia da reserva, mesmo que a chamada tenha atravessado a meia-noite."""
    try:
        conn = get_db()
        try:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE IaUso SET total = GREATEST(total - 1, 0)
                WHERE usuario_id = %s AND dia = %s AND recurso = %s
            """, (uid, dia or dia_local_cota(), recurso))
            conn.commit()
        finally:
            conn.close()
    except Exception as e:
        log_erro("liberar_uso_ia", e)


def _bloqueio_ia(uid, recurso, limite):
    """(None, dia_reservado) se pode usar a IA agora; senão (resposta de erro, None)."""
    if not ia_service.ia_configurada():
        return (jsonify({"error": "O assistente de IA não está disponível no momento."}), 503), None
    if not usuario_consentiu_ia(uid):
        return (jsonify({
            "error": "Para usar a IA, aceite primeiro o envio dos seus registros ao assistente.",
            "codigo": "consentimento_necessario",
        }), 403), None
    dia = reservar_uso_ia(uid, recurso, limite)
    if not dia:
        return (jsonify({"error": "Você atingiu o limite diário de uso da IA. Tente novamente amanhã."}), 429), None
    return None, dia


@app.route("/api/ia/status")
@login_required
def api_ia_status():
    try:
        consentido = usuario_consentiu_ia(request.current_user["usuario_id"])
    except Exception as e:
        log_erro("api_ia_status", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    return jsonify({"disponivel": ia_service.ia_configurada(), "consentido": consentido})


@app.route("/api/ia/consentimento", methods=["POST"])
@login_required
def api_ia_consentimento():
    """Registra (aceito=true) ou revoga (aceito=false) o consentimento para usar a IA."""
    data = request.get_json(silent=True) or {}
    aceito = data.get("aceito") is True
    try:
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute(
            """UPDATE Usuarios SET ia_consentimento_em = IF(%s, CURRENT_TIMESTAMP, NULL),
                                   ia_consentimento_versao = IF(%s, %s, NULL)
               WHERE id = %s""",
            (aceito, aceito, VERSAO_CONSENTIMENTO_IA, request.current_user["usuario_id"]))
        conn.commit()
        conn.close()
        return jsonify({"consentido": aceito})
    except Exception as e:
        log_erro("api_ia_consentimento", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500


@app.route("/api/ia/sintoma/interpretar", methods=["POST"])
@login_required
def api_ia_interpretar():
    """Um passo da conversa de cadastro por texto/voz. NÃO grava nada: devolve o
    rascunho/pergunta e, quando completo, o payload que o app envia ao POST /api/sintomas."""
    uid = request.current_user["usuario_id"]
    data = request.get_json(silent=True) or {}

    mensagem = data.get("mensagem")
    if not isinstance(mensagem, str) or not mensagem.strip():
        return jsonify({"error": "Escreva ou fale o que você está sentindo."}), 400
    if len(mensagem) > ia_service.MAX_MENSAGEM:
        return jsonify({"error": "A mensagem ficou muito longa. Conte de forma mais resumida."}), 400

    historico = data.get("historico")
    turnos = sum(1 for h in historico if isinstance(h, dict) and h.get("papel") == "paciente") \
        if isinstance(historico, list) else 0
    if turnos >= ia_service.MAX_TURNOS_PACIENTE:
        return jsonify({"error": "A conversa ficou longa. Use o botão + para completar o registro manualmente."}), 400

    agora = ia_service.parse_agora_local(data.get("agora_local"), datetime.now())
    limite = _limite_ia("IA_LIMITE_DIARIO_INTERPRETAR", 40)

    try:
        bloqueio, dia_reservado = _bloqueio_ia(uid, "interpretar", limite)
    except Exception as e:
        log_erro("api_ia_interpretar (bloqueio)", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if bloqueio:
        return bloqueio

    try:
        resultado = ia_service.interpretar_mensagem(mensagem, data.get("rascunho"), historico, agora)
    except ia_service.IAIndisponivel:
        liberar_uso_ia(uid, "interpretar", dia_reservado)
        return jsonify({"error": "O assistente de IA está indisponível agora. Tente de novo em instantes ou use o botão + para registrar manualmente."}), 503
    except ia_service.IASaidaInvalida:
        liberar_uso_ia(uid, "interpretar", dia_reservado)
        return jsonify({"error": "Não consegui entender essa mensagem. Pode contar de outro jeito?"}), 422
    except Exception as e:
        liberar_uso_ia(uid, "interpretar", dia_reservado)
        log_erro("api_ia_interpretar", e)
        return jsonify({"error": MSG_ERRO_INTERNO}), 500
    return jsonify(resultado)


@app.route("/api/ia/resumo", methods=["POST"])
@login_required
def api_ia_resumo():
    """Gera o resumo por IA dos sintomas do próprio usuário no período."""
    uid = request.current_user["usuario_id"]
    data = request.get_json(silent=True) or {}
    try:
        data_inicio, data_fim = _periodo_da_requisicao(data)
    except ValueError:
        return jsonify({"error": MSG_DATA_INVALIDA}), 400

    try:
        usuario, sintomas = buscar_sintomas_usuario(uid, data_inicio, data_fim)
        remedios = buscar_remedios_tomados(uid, data_inicio, data_fim)
    except Exception as e:
        log_erro("api_ia_resumo (consulta)", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if not usuario:
        return jsonify({"error": "Usuário não encontrado"}), 404
    if not sintomas:
        return jsonify({"error": "Nenhum sintoma encontrado no período escolhido."}), 400

    limite = _limite_ia("IA_LIMITE_DIARIO_RESUMO", 10)
    try:
        bloqueio, dia_reservado = _bloqueio_ia(uid, "resumo", limite)
    except Exception as e:
        log_erro("api_ia_resumo (bloqueio)", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if bloqueio:
        return bloqueio

    try:
        # Só os registros do paciente (sintomas e doses de remédio): nome e e-mail nunca saem do servidor.
        resumo = ia_service.gerar_resumo(
            sintomas,
            data_inicio.isoformat() if data_inicio else None,
            data_fim.isoformat() if data_fim else None,
            remedios=remedios)
    except ia_service.IAIndisponivel:
        liberar_uso_ia(uid, "resumo", dia_reservado)
        return jsonify({"error": "O assistente de IA está indisponível agora. Tente de novo em instantes."}), 503
    except ia_service.IASaidaInvalida:
        liberar_uso_ia(uid, "resumo", dia_reservado)
        return jsonify({"error": "Não consegui montar o resumo agora. Tente novamente."}), 422
    except Exception as e:
        liberar_uso_ia(uid, "resumo", dia_reservado)
        log_erro("api_ia_resumo", e)
        return jsonify({"error": MSG_ERRO_INTERNO}), 500

    resumo["periodo"] = {
        "inicio": data_inicio.isoformat() if data_inicio else None,
        "fim": data_fim.isoformat() if data_fim else None,
    }
    return jsonify(resumo)


def _lista_de_textos(valor, maximo, limite):
    itens = [ia_service._texto(x, limite) for x in valor] if isinstance(valor, list) else []
    return [i for i in itens if i][:maximo]


@app.route("/api/ia/relatorio/pdf", methods=["POST"])
@login_required
def api_ia_relatorio_pdf():
    """PDF com o resumo por IA (já revisado/editado pelo paciente). Não chama a IA:
    as estatísticas são recalculadas aqui a partir dos dados do próprio usuário."""
    uid = request.current_user["usuario_id"]
    data = request.get_json(silent=True) or {}
    try:
        data_inicio, data_fim = _periodo_da_requisicao(data)
    except ValueError:
        return jsonify({"error": MSG_DATA_INVALIDA}), 400

    resumo = ia_service._texto(data.get("resumo"), 2000)
    if not resumo:
        return jsonify({"error": "Gere o resumo antes de exportar o PDF."}), 400

    try:
        usuario, sintomas = buscar_sintomas_usuario(uid, data_inicio, data_fim)
        remedios = buscar_remedios_tomados(uid, data_inicio, data_fim)
    except Exception as e:
        log_erro("api_ia_relatorio_pdf (consulta)", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if not usuario:
        return jsonify({"error": "Usuário não encontrado"}), 404

    ia = {
        "resumo": resumo,
        "destaques": _lista_de_textos(data.get("destaques"), 8, 300),
        "perguntas": _lista_de_textos(data.get("perguntas"), 8, 300),
        "estatisticas": ia_service.calcular_estatisticas(sintomas),
    }
    try:
        pdf = gerar_pdf_relatorio(usuario, sintomas,
                                  data_inicio.isoformat() if data_inicio else None,
                                  data_fim.isoformat() if data_fim else None, ia=ia,
                                  remedios=remedios)
    except Exception as e:
        log_erro("api_ia_relatorio_pdf (geração do PDF)", e)
        return jsonify({"error": "Não foi possível gerar o relatório em PDF no momento."}), 500
    return _enviar_pdf(pdf)


# ── Agenda de remédios ────────────────────────────────────────────────────────

FOTO_MED_LADO = 800        # foto guardada no cadastro do remédio
FOTO_LEITURA_LADO = 1568   # foto enviada à IA para ler a caixa (não é guardada)
MSG_MED_NAO_ENCONTRADO = "Remédio não encontrado."

_COLUNAS_MED = """m.id, m.nome, m.principio_ativo, m.indicacao, m.concentracao, m.forma, m.dose, m.horarios,
    m.dias_semana, m.data_inicio, m.data_fim, m.observacoes, m.codigo_barras, m.ativo,
    m.uso, m.cor, m.criado_em, (f.medicamento_id IS NOT NULL) AS tem_foto"""


def _med_da_linha(row):
    med = dict(row)
    med["horarios"] = meds.horarios_do_banco(med["horarios"])
    med["dias_semana"] = meds.dias_do_banco(med["dias_semana"])
    med["ativo"] = bool(med["ativo"])
    med["tem_foto"] = bool(med["tem_foto"])
    return med


def _buscar_medicamentos(cursor, uid, med_id=None):
    sql = f"""SELECT {_COLUNAS_MED} FROM Medicamentos m
              LEFT JOIN FotoMedicamento f ON f.medicamento_id = m.id
              WHERE m.usuario_id = %s"""
    params = [uid]
    if med_id is not None:
        sql += " AND m.id = %s"
        params.append(med_id)
    sql += " ORDER BY m.ativo DESC, m.nome"
    cursor.execute(sql, params)
    return [_med_da_linha(r) for r in cursor.fetchall()]


def _valores_med(m):
    return (m["nome"], m["principio_ativo"], m["indicacao"], m["concentracao"], m["forma"], m["dose"],
            meds.horarios_para_banco(m["horarios"]), meds.dias_para_banco(m["dias_semana"]),
            m["data_inicio"], m["data_fim"], m["observacoes"], m["codigo_barras"], int(m["ativo"]),
            m["uso"], m["cor"])


def _hoje_local():
    return datetime.now(FUSO_COTA_IA).date()


@app.route("/api/medicamentos", methods=["GET", "POST"])
@login_required
def api_medicamentos():
    uid = request.current_user["usuario_id"]
    if request.method == "POST":
        corpo = request.get_json(silent=True)
        med, erro = meds.validar_medicamento(corpo, hoje=_hoje_local())
        if erro:
            return jsonify({"error": erro}), 400
        quando = None
        if med["uso"] == "dose_unica":
            quando, erro = meds.validar_quando_tomou(corpo.get("quando_tomou"), _hoje_local())
            if erro:
                return jsonify({"error": erro}), 400
            med["data_inicio"] = quando[0]
        try:
            conn = get_db()
            try:
                cursor = conn.cursor(DictCursor)
                cursor.execute("""INSERT INTO Medicamentos (nome, principio_ativo, indicacao, concentracao,
                                      forma, dose, horarios, dias_semana, data_inicio, data_fim, observacoes,
                                      codigo_barras, ativo, uso, cor, usuario_id)
                                  VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                               _valores_med(med) + (uid,))
                novo_id = cursor.lastrowid
                if quando:
                    # Dose única: o remédio e a dose entram juntos (mesma transação).
                    cursor.execute("""INSERT INTO TomadaMedicamento (medicamento_id, data, horario, status)
                                      VALUES (%s, %s, %s, 'tomado')""", (novo_id,) + quando)
                conn.commit()
                criado = _buscar_medicamentos(cursor, uid, novo_id)[0]
            finally:
                conn.close()
        except Exception as e:
            log_erro("api_medicamentos (POST)", e)
            return jsonify({"error": MSG_ERRO_BANCO}), 500
        return jsonify(criado), 201

    try:
        conn = get_db()
        try:
            # Só tratamentos: a dose única não vira lista para reaproveitar; ela fica
            # no histórico (agenda do dia e calendário).
            lista = [m for m in _buscar_medicamentos(conn.cursor(DictCursor), uid)
                     if m["uso"] == "agendado"]
        finally:
            conn.close()
    except Exception as e:
        log_erro("api_medicamentos (GET)", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    return jsonify(lista)


@app.route("/api/medicamentos/<int:med_id>", methods=["GET", "PUT", "DELETE"])
@login_required
def api_medicamento_detalhe(med_id):
    uid = request.current_user["usuario_id"]
    med = None
    if request.method == "PUT":
        med, erro = meds.validar_medicamento(request.get_json(silent=True), hoje=_hoje_local())
        if erro:
            return jsonify({"error": erro}), 400
    try:
        conn = get_db()
        try:
            cursor = conn.cursor(DictCursor)
            # Sempre filtrando por usuario_id: ninguém mexe no remédio de outra pessoa.
            if request.method == "DELETE":
                cursor.execute("DELETE FROM Medicamentos WHERE id = %s AND usuario_id = %s", (med_id, uid))
                conn.commit()
                if cursor.rowcount == 0:
                    return jsonify({"error": MSG_MED_NAO_ENCONTRADO}), 404
                return jsonify({"message": "Remédio excluído."})
            if request.method == "PUT":
                cursor.execute("""UPDATE Medicamentos SET nome=%s, principio_ativo=%s, indicacao=%s, concentracao=%s,
                                      forma=%s, dose=%s, horarios=%s, dias_semana=%s, data_inicio=%s,
                                      data_fim=%s, observacoes=%s, codigo_barras=%s, ativo=%s,
                                      uso=%s, cor=%s
                                  WHERE id = %s AND usuario_id = %s""",
                               _valores_med(med) + (med_id, uid))
                conn.commit()
            encontrados = _buscar_medicamentos(cursor, uid, med_id)
        finally:
            conn.close()
    except Exception as e:
        log_erro(f"api_medicamento_detalhe ({request.method})", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if not encontrados:
        return jsonify({"error": MSG_MED_NAO_ENCONTRADO}), 404
    return jsonify(encontrados[0])


@app.route("/api/medicamentos/<int:med_id>/foto", methods=["GET", "PUT", "DELETE"])
@login_required
def api_medicamento_foto(med_id):
    uid = request.current_user["usuario_id"]
    jpeg = None
    if request.method == "PUT":
        arquivo = request.files.get("foto")
        try:
            jpeg = processar_foto(arquivo.read() if arquivo else b"", FOTO_MED_LADO, quadrado=False)
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
    try:
        conn = get_db()
        try:
            cursor = conn.cursor()
            cursor.execute("SELECT 1 FROM Medicamentos WHERE id = %s AND usuario_id = %s", (med_id, uid))
            if not cursor.fetchone():
                return jsonify({"error": MSG_MED_NAO_ENCONTRADO}), 404
            if request.method == "PUT":
                cursor.execute("""INSERT INTO FotoMedicamento (medicamento_id, imagem) VALUES (%s, %s)
                                  ON DUPLICATE KEY UPDATE imagem = VALUES(imagem)""", (med_id, jpeg))
                conn.commit()
                return jsonify({"message": "Foto salva!", "tem_foto": True})
            if request.method == "DELETE":
                cursor.execute("DELETE FROM FotoMedicamento WHERE medicamento_id = %s", (med_id,))
                conn.commit()
                return jsonify({"message": "Foto removida.", "tem_foto": False})
            cursor.execute("SELECT imagem FROM FotoMedicamento WHERE medicamento_id = %s", (med_id,))
            row = cursor.fetchone()
        finally:
            conn.close()
    except Exception as e:
        log_erro(f"api_medicamento_foto ({request.method})", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if not row:
        return jsonify({"error": "Este remédio não tem foto."}), 404
    resposta = send_file(BytesIO(row[0]), mimetype="image/jpeg")
    resposta.headers["Cache-Control"] = "private, no-store"
    return resposta


def _dia_da_agenda(valor):
    """Dia pedido na agenda: até 1 ano para trás e 1 ano para frente."""
    dia = meds.data_valida(valor) if valor else _hoje_local()
    if not dia or abs((dia - _hoje_local()).days) > 366:
        return None
    return dia


@app.route("/api/medicamentos/agenda")
@login_required
def api_medicamentos_agenda():
    uid = request.current_user["usuario_id"]
    dia = _dia_da_agenda(request.args.get("data"))
    if not dia:
        return jsonify({"error": MSG_DATA_INVALIDA}), 400
    try:
        conn = get_db()
        try:
            cursor = conn.cursor(DictCursor)
            lista = _buscar_medicamentos(cursor, uid)
            cursor.execute("""SELECT t.medicamento_id, t.horario, t.status, t.observacao
                              FROM TomadaMedicamento t
                              JOIN Medicamentos m ON m.id = t.medicamento_id
                              WHERE m.usuario_id = %s AND t.data = %s""", (uid, dia))
            tomadas = {(r["medicamento_id"], r["horario"]): {"status": r["status"],
                                                             "observacao": r["observacao"]}
                       for r in cursor.fetchall()}
        finally:
            conn.close()
    except Exception as e:
        log_erro("api_medicamentos_agenda", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    return jsonify({"data": dia.isoformat(), "doses": meds.agenda_do_dia(lista, dia, tomadas)})


@app.route("/api/medicamentos/calendario")
@login_required
def api_medicamentos_calendario():
    """Quantas doses foram tomadas em cada dia do mês: {"2026-12-14": 3, ...}."""
    try:
        ano = int(request.args.get("ano", _hoje_local().year))
        mes = int(request.args.get("mes", _hoje_local().month))
    except ValueError:
        return jsonify({"error": "Mês ou ano inválido"}), 400
    if not _ano_mes_validos(ano, mes):
        return jsonify({"error": "Mês ou ano inválido"}), 400
    ini_mes, prox_mes = _intervalo_mes(ano, mes)
    try:
        conn = get_db()
        try:
            cursor = conn.cursor(DictCursor)
            cursor.execute("""SELECT t.data, COUNT(*) AS total FROM TomadaMedicamento t
                              JOIN Medicamentos m ON m.id = t.medicamento_id
                              WHERE m.usuario_id = %s AND t.status = 'tomado'
                                AND t.data >= %s AND t.data < %s
                              GROUP BY t.data""",
                           (request.current_user["usuario_id"], ini_mes.date(), prox_mes.date()))
            linhas = cursor.fetchall()
        finally:
            conn.close()
    except Exception as e:
        log_erro("api_medicamentos_calendario", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    return jsonify({r["data"].isoformat(): int(r["total"]) for r in linhas})


@app.route("/api/medicamentos/<int:med_id>/tomadas", methods=["POST", "DELETE"])
@login_required
def api_medicamento_tomada(med_id):
    """Marca uma dose como tomada/pulada (POST) ou desfaz a marcação (DELETE).

    Fora dos horários previstos (dose extra de um tratamento), a dose é
    avulsa: só pode ser "tomado" e pode levar um motivo curto em 'observacao'."""
    uid = request.current_user["usuario_id"]
    data = request.get_json(silent=True) or {}
    dia = meds.data_valida(data.get("data")) if data.get("data") else None
    horario = meds.hora_valida(data.get("horario"))
    if not dia or not horario:
        return jsonify({"error": "Informe o dia e o horário da dose."}), 400
    hoje = _hoje_local()
    # Margem de 1 dia para o fuso do celular; não se marca dose de dias futuros.
    if dia > hoje + timedelta(days=1) or dia < hoje - timedelta(days=366):
        return jsonify({"error": "Só dá para marcar doses de hoje ou de dias anteriores."}), 400
    status = data.get("status")
    if request.method == "POST" and status not in meds.STATUS_TOMADA:
        return jsonify({"error": "Status inválido."}), 400
    observacao = meds.texto(data.get("observacao"), 200) or None
    try:
        conn = get_db()
        try:
            cursor = conn.cursor(DictCursor)
            encontrados = _buscar_medicamentos(cursor, uid, med_id)
            if not encontrados:
                return jsonify({"error": MSG_MED_NAO_ENCONTRADO}), 404
            if request.method == "DELETE":
                cursor.execute("""DELETE FROM TomadaMedicamento
                                  WHERE medicamento_id = %s AND data = %s AND horario = %s""",
                               (med_id, dia, horario))
                if encontrados[0]["uso"] == "dose_unica":
                    # A dose única só existe pela dose: desfeita a dose, some o registro.
                    cursor.execute("""DELETE FROM Medicamentos m WHERE m.id = %s AND m.usuario_id = %s
                                      AND NOT EXISTS (SELECT 1 FROM TomadaMedicamento t
                                                      WHERE t.medicamento_id = m.id)""",
                                   (med_id, uid))
                conn.commit()
                return jsonify({"status": None})
            med = encontrados[0]
            if med["uso"] == "dose_unica":
                return jsonify({"error": "Esse remédio foi registrado como dose única. "
                                         "Para uma nova dose, registre de novo pela caixa."}), 400
            if not meds.dose_agendada(med, dia, horario) and status != "tomado":
                return jsonify({"error": "Só dá para pular uma dose que estava na agenda."}), 400
            cursor.execute("""INSERT INTO TomadaMedicamento (medicamento_id, data, horario, status,
                                                             observacao)
                              VALUES (%s, %s, %s, %s, %s)
                              ON DUPLICATE KEY UPDATE status = VALUES(status),
                                  observacao = COALESCE(VALUES(observacao), observacao)""",
                           (med_id, dia, horario, status, observacao))
            conn.commit()
        finally:
            conn.close()
    except Exception as e:
        log_erro(f"api_medicamento_tomada ({request.method})", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    return jsonify({"status": status})


@app.route("/api/ia/medicamento/ler-caixa", methods=["POST"])
@login_required
def api_ia_ler_caixa():
    """A IA lê a foto da caixa e devolve um rascunho (nome, princípio ativo, concentração,
    forma, quantidade, código de barras). NÃO grava nada e NÃO guarda a foto: a pessoa
    confere o rascunho, completa dose e horários e só então salva."""
    uid = request.current_user["usuario_id"]
    arquivo = request.files.get("foto")
    try:
        jpeg = processar_foto(arquivo.read() if arquivo else b"", FOTO_LEITURA_LADO, quadrado=False)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400

    limite = _limite_ia("IA_LIMITE_DIARIO_CAIXA", 20)
    try:
        bloqueio, dia_reservado = _bloqueio_ia(uid, "caixa", limite)
    except Exception as e:
        log_erro("api_ia_ler_caixa (bloqueio)", e)
        return jsonify({"error": MSG_ERRO_BANCO}), 500
    if bloqueio:
        return bloqueio

    try:
        resultado = ia_service.ler_caixa_medicamento(jpeg)
    except ia_service.IAIndisponivel:
        liberar_uso_ia(uid, "caixa", dia_reservado)
        return jsonify({"error": "O assistente de IA está indisponível agora. Preencha os dados à mão ou tente de novo em instantes."}), 503
    except ia_service.IASaidaInvalida:
        liberar_uso_ia(uid, "caixa", dia_reservado)
        return jsonify({"error": "Não consegui ler essa foto. Tente de novo ou preencha à mão."}), 422
    except Exception as e:
        liberar_uso_ia(uid, "caixa", dia_reservado)
        log_erro("api_ia_ler_caixa", e)
        return jsonify({"error": MSG_ERRO_INTERNO}), 500

    if resultado["situacao"] == "nao_e_remedio":
        return jsonify({"error": "Não encontrei uma embalagem de remédio nessa foto. Fotografe a frente da caixa."}), 422
    if resultado["situacao"] == "ilegivel":
        return jsonify({"error": "Não consegui ler o nome do remédio. Tente uma foto mais de perto, com boa luz e sem reflexo."}), 422
    return jsonify(resultado["rascunho"])


@app.route('/api/health')
def health():
    return jsonify({'status': 'ok'}), 200


if __name__ == '__main__':
    app.run(host="0.0.0.0", port=5000, debug=False)
