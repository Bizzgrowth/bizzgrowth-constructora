# Configuración de OpenProject para Constructora Horizonte.
# Se ejecuta dentro del contenedor con:  bundle exec rails runner /tmp/horizonte/configurar.rb
# Lee /tmp/horizonte/entrada.json (obras, equipo y fotos preparados por scripts/openproject/instalar.js)
# y escribe un JSON con ids y tokens entre las marcas HZ-INICIO / HZ-FIN.
require 'json'

entrada = JSON.parse(File.read('/tmp/horizonte/entrada.json'))
salida = { 'usuarios' => {}, 'proyectos' => {}, 'avisos' => [] }
aviso = ->(t) { salida['avisos'] << t }
sistema = User.system

# ---------------------------------------------------------------- ajustes generales
{
  'app_title' => 'Horizonte Obras',
  'available_languages' => %w[es en],
  'login_required' => true,
  'plugin_openproject_avatars' => { 'enable_gravatars' => false, 'enable_local_avatars' => true },
}.each do |clave, valor|
  Setting.send("#{clave}=", valor)
rescue => e
  aviso.("ajuste #{clave}: #{e.message}")
end

# ---------------------------------------------------------------- tipos propios
plantilla = Type.where(is_milestone: false).order(:position).first
def color_hz(nombre, hex)
  Color.find_by(name: nombre) || Color.create!(name: nombre, hexcode: hex)
end
tipos = {}
[['Etapa', '#3F3F46', false], ['Parte diario', '#71717A', false], ['Alerta', '#B91C1C', false]].each do |nombre, hex, hito|
  t = Type.find_by(name: nombre) || Type.new(name: nombre)
  t.is_milestone = hito
  t.is_default = true
  t.is_in_roadmap = true
  t.color = color_hz("Horizonte #{nombre}", hex)
  t.save!
  if Workflow.where(type_id: t.id).none? && plantilla
    Workflow.where(type_id: plantilla.id).find_each do |w|
      Workflow.create!(w.attributes.except('id').merge('type_id' => t.id))
    end
  end
  tipos[nombre] = t
end
hito = Type.where(is_milestone: true).first
salida['tipos'] = tipos.transform_values(&:id).merge('Hito' => hito&.id)

# ---------------------------------------------------------------- personas (con foto real)
def foto_avatar(usuario, ruta, aviso)
  return unless ruta && File.exist?(ruta)
  usuario.attachments.where(description: 'avatar').destroy_all
  Attachment.create!(container: usuario, author: usuario, file: File.open(ruta), description: 'avatar')
rescue => e
  aviso.("avatar #{usuario.login}: #{e.message}")
end

entrada['personas'].each do |p|
  u = User.find_by(login: p['login']) || User.new(login: p['login'])
  u.firstname = p['nombre']
  u.lastname = p['apellido']
  u.mail = p['correo']
  u.language = 'es'
  u.admin = !!p['admin']
  u.status = User.statuses[:active]
  if u.new_record?
    u.password = u.password_confirmation = p['clave']
  end
  u.save!
  foto_avatar(u, p['foto'], aviso)
  # Token de API propio (así lo que manda cada persona queda con su nombre en OpenProject)
  Token::API.where(user_id: u.id).destroy_all
  token = begin
    Token::API.create!(user: u, token_name: 'horizonte-bitacora')
  rescue
    Token::API.create!(user: u)
  end
  salida['usuarios'][p['login']] = { 'id' => u.id, 'token' => token.plain_value }
end

# Dueño = administrador de la instancia
if (adm = User.find_by(login: 'admin'))
  adm.firstname = entrada['dueno']['nombre']
  adm.lastname = entrada['dueno']['apellido']
  adm.language = 'es'
  adm.save!(validate: false)
  foto_avatar(adm, entrada['dueno']['foto'], aviso)
  Token::API.where(user_id: adm.id).destroy_all
  tadm = begin
    Token::API.create!(user: adm, token_name: 'horizonte-motor')
  rescue
    Token::API.create!(user: adm)
  end
  salida['usuarios']['admin'] = { 'id' => adm.id, 'token' => tadm.plain_value }
end

# ---------------------------------------------------------------- proyectos de ejemplo de OpenProject: se archivan
Project.where(identifier: %w[demo-project your-scrum-project]).find_each do |p|
  p.update_column(:active, false)
end

# ---------------------------------------------------------------- roles
roles = ProjectRole.where(builtin: 0).to_a
rol_admin = roles.max_by { |r| r.permissions.size }
rol_miembro = roles.find { |r| r.name =~ /miembro|member/i } || rol_admin

# ---------------------------------------------------------------- obras como proyectos
entrada['obras'].each do |o|
  p = Project.find_by(identifier: o['identificador']) || Project.new(identifier: o['identificador'])
  p.workspace_type = 'project' if p.respond_to?(:workspace_type=)
  p.name = o['nombre']
  p.description = o['descripcion']
  p.public = false
  p.active = true
  p.types = (Type.where(is_default: true).to_a + tipos.values + [hito].compact).uniq
  p.save!
  %w[work_package_tracking gantt wiki news calendar_view board_view team_planner_view].each do |m|
    p.enabled_modules.find_or_create_by(name: m) rescue nil
  end
  o['miembros'].each do |login, tipo_rol|
    u = User.find_by(login: login)
    next unless u
    m = Member.find_by(project: p, principal: u) || Member.new(project: p, principal: u)
    m.roles = [tipo_rol == 'admin' ? rol_admin : rol_miembro]
    m.save!
  end
  # Página de wiki con el enlace al panel del copiloto (aparece en el menú del proyecto)
  begin
    wiki = p.wiki || Wiki.create!(project: p, start_page: 'Copiloto y WhatsApp')
    pagina = WikiPage.find_by(wiki: wiki, title: 'Copiloto y WhatsApp') || WikiPage.new(wiki: wiki, title: 'Copiloto y WhatsApp', author: sistema)
    pagina.text = o['wiki']
    pagina.author ||= sistema
    pagina.save!
    MenuItems::WikiMenuItem.find_or_create_by!(navigatable_id: wiki.id, name: pagina.slug) do |mi|
      mi.title = 'Copiloto y WhatsApp'
    end
  rescue => e
    aviso.("wiki #{p.identifier}: #{e.message}")
  end
  salida['proyectos'][o['obra_id'].to_s] = { 'id' => p.id, 'identificador' => p.identifier }
end

# ---------------------------------------------------------------- tema Horizonte (logo y colores)
begin
  estilo = CustomStyle.current || CustomStyle.create!
  if File.exist?('/tmp/horizonte/logo.png')
    estilo.logo = File.open('/tmp/horizonte/logo.png')
    estilo.favicon = File.open('/tmp/horizonte/favicon.png') if File.exist?('/tmp/horizonte/favicon.png')
    estilo.touch_icon = File.open('/tmp/horizonte/favicon.png') if File.exist?('/tmp/horizonte/favicon.png')
    estilo.save!
  end
  colores = entrada['colores']
  variables = (OpenProject::CustomStyles::Design.customizable_variables rescue colores.keys)
  salida['variables_tema'] = variables
  colores.each do |var, hex|
    next unless variables.include?(var)
    c = DesignColor.find_or_initialize_by(variable: var)
    c.hexcode = hex
    c.save!
  end
  estilo.update_column(:updated_at, Time.now)
rescue => e
  aviso.("tema: #{e.message}")
end
salida['tema_disponible'] = (EnterpriseToken.allows_to?(:define_custom_style) rescue nil)

# Sin recorrido de bienvenida para el equipo y el dueño
User.where(login: salida['usuarios'].keys).update_all(first_login: false) rescue aviso.('first_login')

puts 'HZ-INICIO'
puts salida.to_json
puts 'HZ-FIN'
