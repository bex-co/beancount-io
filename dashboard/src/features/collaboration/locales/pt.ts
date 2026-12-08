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
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Foi adicionado {count} colaborador",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "Foram adicionados {count} colaboradores",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Foram adicionados {count} colaboradores",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Permissão atualizada para {count} colaborador",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "Permissão atualizada para {count} colaboradores",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Permissão atualizada para {count} colaboradores",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Colaborador removido com sucesso",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Colaboradores",
    description: "People who can access the ledger",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Erro ao carregar colaboradores",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "O plano do proprietário deste livro não permite mais colaboradores. Só o proprietário pode fazer upgrade para adicionar mais.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Falha ao adicionar colaborador",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Falha ao remover colaborador",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Saiu do repositório com sucesso",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Falha ao sair do repositório",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Sair do livro-razão",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Tem certeza de que deseja sair deste livro-razão? Você perderá o acesso e precisará ser convidado novamente para recuperá-lo.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Sair do livro-razão ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Sair do livro-razão",
    description: "Button text to confirm leaving the ledger",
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
  "collaboration.joined": {
    message: "Entrou em",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Nenhum colaborador",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Este livro-razão ainda não tem colaboradores.",
    description: "Empty state description for collaborators",
  },
  "collaboration.noEmail": {
    message: "Sem e-mail",
    description: "Label when user has no email",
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
  "collaboration.removeCollaborator": {
    message: "Remover colaborador",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Tem certeza de que deseja remover",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "deste livro-razão? Esta ação não pode ser desfeita.",
    description: "Suffix for remove collaborator confirmation",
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
  "collaboration.user": {
    message: "Usuário",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Este usuário já está incluído no convite.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default ptCollaboration;
