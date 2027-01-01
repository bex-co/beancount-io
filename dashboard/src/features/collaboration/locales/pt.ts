export interface TranslationEntry {
  message: string;
  description: string;
}

const ptCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Administrador",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Permissão",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Leitura",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Escrita",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Colaborador atual com a permissão «{permission}»",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Já tem a permissão selecionada",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "É preciso verificar a permissão atual",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "A permissão mudará de «{current}» para «{requested}»",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Erro ao carregar colaboradores",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Falha ao adicionar colaborador",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.inviteCollaborator": {
    message: "Convidar colaborador",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Convidar colaboradores",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Pesquise e selecione usuários para convidar como colaboradores deste livro-razão.",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.noUsersFound": {
    message:
      "Nenhuma correspondência exata. Confira o nome de usuário ou o endereço de e-mail.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Remover {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Remover {name} do livro-razão",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Uma correspondência foi encontrada.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Pesquisar usuários",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Pesquisando...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Usuários selecionados",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Digite pelo menos 2 caracteres para pesquisar",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message:
      "Digite o nome de usuário completo ou o endereço de e-mail completo.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Usuário desconhecido",
    description: "Label for unknown user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Este usuário já está incluído no convite.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default ptCollaboration;
