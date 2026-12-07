export interface TranslationEntry {
  message: string;
  description: string;
}

const ptDashboardPage: Record<string, TranslationEntry> = {
  "page.dashboard.createLedger": {
    message: "Criar livro-razão",
    description: "Button to create new ledger",
  },
  "page.dashboard.createNewLedger": {
    message: "Criar novo livro-razão",
    description: "Dialog title for creating ledger",
  },
  "page.dashboard.createNewLedgerDescription": {
    message:
      "Crie um novo livro-razão Beancount para começar a gerenciar suas finanças.",
    description: "Description in create ledger dialog",
  },
  "page.dashboard.dashboard": {
    message: "Painel",
    description: "Dashboard page title shown in sidebar header",
  },
  "page.dashboard.goToDashboard": {
    message: "Ir para o painel",
    description:
      "Aria label for the home/logo button navigating to the dashboard",
  },
  "page.dashboard.deleteLedger": {
    message: "Excluir livro",
    description: "Button tooltip or action for deleting ledger",
  },
  "page.dashboard.deleteLedgerConfirm": {
    message:
      'Tem certeza de que deseja excluir "{name}"? Esta ação não pode ser desfeita.',
    description:
      "Confirmation message for ledger deletion (contains {name} placeholder)",
  },
  "page.dashboard.deleting": {
    message: "Excluindo...",
    description: "Button state while deleting",
  },
  "page.dashboard.descriptionOptional": {
    message: "Descrição (opcional)",
    description: "Description field label with optional indicator",
  },
  "page.dashboard.editLedger": {
    message: "Editar livro",
    description: "Button tooltip for editing ledger",
  },
  "page.dashboard.editLedgerSettings": {
    message: "Editar configurações do livro",
    description: "Dialog title for editing ledger",
  },
  "page.dashboard.enterDescription": {
    message: "Digite a descrição",
    description: "Placeholder for description input",
  },
  "page.dashboard.enterLedgerName": {
    message: "Digite o nome do livro-razão",
    description: "Placeholder for ledger name input",
  },
  "page.dashboard.failedToLoadLedgers": {
    message: "Falha ao carregar o livro-razãos",
    description: "Error title when ledgers fail to load",
  },
  "page.dashboard.feedError": {
    message: "Falha ao carregar o feed",
    description: "Error message when feed fails to load",
  },
  "page.dashboard.ledgerCreatedSuccess": {
    message: "Livro-razão criado com sucesso",
    description: "Toast notification when ledger created",
  },
  "page.dashboard.ledgerDeletedSuccess": {
    message: "Livro-razão excluído com sucesso",
    description: "Toast notification when ledger deleted",
  },
  "page.dashboard.ledgerLimitReached": {
    message:
      "Você atingiu seu limite de livros-razão. Faça upgrade para criar mais livros.",
    description: "Tooltip shown when save button is disabled due to limit",
  },
  "page.dashboard.ledgerName": {
    message: "Nome do livro-razão",
    description: "Form label for ledger name field",
  },
  "page.dashboard.ledgerSettingsFor": {
    message: "Configurações de {ledger}",
    description:
      "Accessible name and tooltip for a ledger's settings menu; {ledger} is its displayed name",
  },
  "page.dashboard.ledgerUpdatedSuccess": {
    message: "Livro-razão atualizado com sucesso",
    description: "Toast notification when ledger updated",
  },
  "page.dashboard.loadingLedgers": {
    message: "Carregando livros-razão...",
    description: "Message shown while loading ledgers",
  },
  "page.dashboard.manageLedgers": {
    message: "Gerencie seus livros-razão Beancount",
    description: "Description of ledger management",
  },
  "page.dashboard.nameInvalid": {
    message:
      "Use pelo menos uma letra latina (A–Z) ou um dígito: o nome se torna o endereço web do livro.",
    description: "Validation error when name contains only special characters",
  },
  "page.dashboard.nameMaxLength": {
    message: "O nome pode ter no máximo 100 caracteres no endereço web",
    description: "Validation error when name exceeds limit",
  },
  "page.dashboard.descriptionMaxLength": {
    message: "A descrição pode ter no máximo 2048 caracteres.",
    description:
      "Form validation for a ledger description past the service's 2048-character limit",
  },
  "page.dashboard.nameRequired": {
    message: "Nome é obrigatório",
    description: "Validation error when name is missing",
  },
  "page.dashboard.noLedgersFound": {
    message: "Nenhum livro-razão encontrado",
    description: "Message when user has no ledgers",
  },
  "page.dashboard.noLedgersDescription": {
    message:
      "Crie seu primeiro livro-razão para começar a acompanhar suas finanças.",
    description:
      "Empty state description prompting the user to create their first ledger",
  },
  "page.dashboard.private": {
    message: "Privado",
    description: "Privacy status: private/not public",
  },
  "page.dashboard.privateAccess": {
    message: "Somente você e colaboradores podem acessar",
    description: "Description of private access level",
  },
  "page.dashboard.public": {
    message: "Público",
    description: "Privacy status: public/visible to all",
  },
  "page.dashboard.publicWarning": {
    message:
      "Qualquer pessoa com o link pode visualizar seus dados financeiros",
    description: "Warning about public access level",
  },
  "page.dashboard.repositoryName": {
    message: "Nome do repositório",
    description: "Label for the slugified repository name preview",
  },
  "page.dashboard.retry": {
    message: "Tentar novamente",
    description: "Button to retry failed operation",
  },
  "page.dashboard.searchLedgers": {
    message: "Pesquisar livros-razão...",
    description: "Placeholder for ledger search input",
  },
  "page.dashboard.selectLedger": {
    message: "Selecione um livro-razão",
    description: "Accessible name for the ledger selection dialog",
  },
  "page.dashboard.ledgerList": {
    message: "Livros-razão",
    description:
      "Accessible name of the list of ledgers under the ledger switcher's search field",
  },
  "page.dashboard.switchLedgerFrom": {
    message: "{ledger} — trocar de livro-razão",
    description:
      "Accessible name for the ledger switcher, starting with the visible ledger name ({ledger})",
  },
  "page.dashboard.showMore": {
    message: "Mostrar mais",
    description: "Button text to load more feed items",
  },
  "page.dashboard.updateLedgerDetails": {
    message: "Atualize os detalhes do seu livro-razão.",
    description: "Description in edit ledger dialog",
  },
  "page.dashboard.yourLedgers": {
    message: "Seus livros-razão",
    description: "Section title for user's ledgers list",
  },
  "page.dashboard.goToAccount": {
    message: "Ir para a conta de {owner}",
    description: "Tooltip for navigating to owner's account page",
  },
  "page.dashboard.activity": {
    message: "Atividade",
    description:
      "Heading of the user's ledger activity feed on the dashboard home",
  },
  "page.dashboard.activityEmpty": {
    message: "As alterações aos seus livros aparecem aqui.",
    description:
      "Empty state of the activity feed when the user has no ledger commits yet",
  },
  "page.dashboard.activityDescription": {
    message: "Alterações em todos os livros que consegue ver",
    description: "Description under the Activity heading on the dashboard home",
  },
  "page.dashboard.activityRefreshFailed": {
    message:
      "Não foi possível atualizar a atividade. Mostrando a que foi carregada antes.",
    description:
      "Notice above the activity cards when refreshing them failed; the cards shown are from an earlier load",
  },
};

export default ptDashboardPage;
