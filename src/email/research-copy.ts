export const COPY = {
  pt: {
    free: {
      subject: 'Posso te fazer 3 perguntas rápidas sobre o Nascente?',
      greeting: (name: string) =>
        (name ? `Olá, ${name}!` : 'Olá!') + ' A paz de Cristo esteja com você.',
      intro: [
        'Aqui é o Eduardo, criador do Nascente. Obrigado por baixar o app e criar sua conta. Isso significa muito para um projeto que ainda está começando, e eu entrego cada passo dele nas mãos de Deus.',
        'Estou construindo o Nascente junto com quem o usa, e sua opinião vale mais do que qualquer métrica. Poderia responder a este e-mail com 3 respostas curtas? Pode ser em uma frase, sem formalidade:',
      ],
      questions: [
        {
          title:
            'O que te fez baixar o Nascente, e o que você esperava encontrar nele?',
          hint: 'Isso me mostra se o app está cumprindo o que promete.',
        },
        {
          title:
            'Teve algum momento em que você ficou confuso, travou ou algo não funcionou como esperava?',
          hint: 'Pode ser um bug, uma tela estranha ou algo que você não achou.',
        },
        {
          title:
            'Se você pudesse pedir uma coisa para o Nascente fazer, qual seria?',
          hint: 'Pode ser qualquer coisa, mesmo que pareça maluca.',
        },
      ],
      outro: [
        'Eu leio e respondo cada mensagem pessoalmente. Que Deus abençoe o seu dia e a sua vida, e que a Palavra continue sendo luz no seu caminho.',
      ],
      signOff: 'Um abraço,',
    },
    pro: {
      subject:
        'Obrigado por assinar o Nascente Pro. Posso te perguntar 3 coisas?',
      greeting: (name: string) =>
        (name ? `Olá, ${name}!` : 'Olá!') + ' A graça e a paz do Senhor.',
      intro: [
        'Aqui é o Eduardo, criador do Nascente. Quero te agradecer de coração por assinar o Pro. Você está apoiando diretamente o desenvolvimento do app, e eu vejo isso como uma bênção de Deus na caminhada do projeto.',
        'Como você investiu no Nascente, quero ouvir você antes de qualquer outra pessoa. Poderia responder a este e-mail com 3 respostas curtas?',
      ],
      questions: [
        {
          title:
            'Qual recurso Pro você mais usa (destaques, notas, planos, ferramentas de IA, traduções) e o que ele muda no seu estudo da Palavra?',
          hint: 'Assim eu sei o que proteger e o que aprofundar.',
        },
        {
          title: 'O que ainda te frustra, atrapalha ou parece incompleto?',
          hint: 'Pode ser bug, lentidão, uma resposta da IA que não ajudou ou algo que você esperava do Pro e não encontrou.',
        },
        {
          title: 'Qual recurso novo faria o Pro valer ainda mais para você?',
          hint: 'Se tiver uma ideia específica, melhor ainda.',
        },
      ],
      outro: [
        'Cada resposta influencia diretamente o que eu construo a seguir. Que Deus abençoe sua vida, sua família e seus estudos.',
      ],
      signOff: 'Com gratidão,',
    },
    common: {
      author: 'Eduardo',
      brand: 'Nascente',
      unsubscribe: 'Não quero mais receber estes e-mails',
      unsubscribeNote:
        'Você está recebendo este e-mail porque tem uma conta no Nascente.',
      unsubscribed:
        'Pronto! Você não receberá mais e-mails de pesquisa do Nascente. Que Deus te abençoe.',
      invalidLink: 'Link inválido.',
    },
  },

  es: {
    free: {
      subject: '¿Puedo hacerte 3 preguntas rápidas sobre Nascente?',
      greeting: (name: string) =>
        (name ? `¡Hola, ${name}!` : '¡Hola!') +
        ' La paz de Cristo sea contigo.',
      intro: [
        'Soy Eduardo, creador de Nascente. Gracias por descargar la app y crear tu cuenta. Significa mucho para un proyecto que apenas comienza, y pongo cada paso en las manos de Dios.',
        'Estoy construyendo Nascente junto con quienes lo usan, y tu opinión vale más que cualquier métrica. ¿Podrías responder a este correo con 3 respuestas cortas? Puede ser una frase, sin formalidades:',
      ],
      questions: [
        {
          title:
            '¿Qué te llevó a descargar Nascente y qué esperabas encontrar en él?',
          hint: 'Esto me muestra si la app cumple lo que promete.',
        },
        {
          title:
            '¿Hubo algún momento en que te sentiste confundido, te trabaste o algo no funcionó como esperabas?',
          hint: 'Puede ser un error, una pantalla extraña o algo que no encontraste.',
        },
        {
          title: 'Si pudieras pedirle una cosa a Nascente, ¿cuál sería?',
          hint: 'Puede ser cualquier cosa, aunque parezca una locura.',
        },
      ],
      outro: [
        'Leo y respondo cada mensaje personalmente. Que Dios bendiga tu día y tu vida, y que la Palabra siga siendo luz en tu camino.',
      ],
      signOff: 'Un abrazo,',
    },
    pro: {
      subject:
        'Gracias por suscribirte a Nascente Pro. ¿Puedo preguntarte 3 cosas?',
      greeting: (name: string) =>
        (name ? `¡Hola, ${name}!` : '¡Hola!') +
        ' La gracia y la paz del Señor.',
      intro: [
        'Soy Eduardo, creador de Nascente. Quiero agradecerte de corazón por suscribirte a Pro. Estás apoyando directamente el desarrollo de la app, y lo veo como una bendición de Dios en el camino del proyecto.',
        'Como invertiste en Nascente, quiero escucharte antes que a nadie. ¿Podrías responder a este correo con 3 respuestas cortas?',
      ],
      questions: [
        {
          title:
            '¿Qué función Pro usas más (resaltados, notas, planes, herramientas de IA, traducciones) y qué cambia en tu estudio de la Palabra?',
          hint: 'Así sé qué proteger y qué profundizar.',
        },
        {
          title: '¿Qué todavía te frustra, te estorba o te parece incompleto?',
          hint: 'Puede ser un error, lentitud, una respuesta de la IA que no ayudó o algo que esperabas de Pro y no encontraste.',
        },
        {
          title: '¿Qué función nueva haría que Pro valga aún más para ti?',
          hint: 'Si tienes una idea específica, mejor aún.',
        },
      ],
      outro: [
        'Cada respuesta influye directamente en lo que construyo a continuación. Que Dios bendiga tu vida, tu familia y tus estudios.',
      ],
      signOff: 'Con gratitud,',
    },
    common: {
      author: 'Eduardo',
      brand: 'Nascente',
      unsubscribe: 'No quiero recibir más estos correos',
      unsubscribeNote:
        'Recibes este correo porque tienes una cuenta en Nascente.',
    },
  },

  en: {
    free: {
      subject: 'Can I ask you 3 quick questions about Nascente?',
      greeting: (name: string) =>
        (name ? `Hello, ${name}!` : 'Hello!') +
        ' The peace of Christ be with you.',
      intro: [
        "This is Eduardo, creator of Nascente. Thank you for downloading the app and creating your account. It means a lot to a project that is just getting started, and I place every step of it in God's hands.",
        'I am building Nascente together with the people who use it, and your opinion is worth more than any metric. Could you reply to this email with 3 short answers? One sentence is fine, no formalities:',
      ],
      questions: [
        {
          title:
            'What made you download Nascente, and what did you expect to find in it?',
          hint: 'This shows me whether the app is delivering on its promise.',
        },
        {
          title:
            'Was there a moment when you felt confused, got stuck, or something did not work as you expected?',
          hint: "It could be a bug, a strange screen, or something you couldn't find.",
        },
        {
          title: 'If you could ask Nascente to do one thing, what would it be?',
          hint: 'Anything goes, even if it sounds crazy.',
        },
      ],
      outro: [
        'I read and personally reply to every message. May God bless your day and your life, and may the Word keep being a light on your path.',
      ],
      signOff: 'Warmly,',
    },
    pro: {
      subject:
        'Thank you for subscribing to Nascente Pro. Can I ask you 3 things?',
      greeting: (name: string) =>
        (name ? `Hello, ${name}!` : 'Hello!') +
        ' The grace and peace of the Lord.',
      intro: [
        'This is Eduardo, creator of Nascente. I want to thank you from the bottom of my heart for subscribing to Pro. You are directly supporting the development of the app, and I see it as a blessing from God on the journey of this project.',
        'Since you invested in Nascente, I want to hear from you before anyone else. Could you reply to this email with 3 short answers?',
      ],
      questions: [
        {
          title:
            'Which Pro feature do you use the most (highlights, notes, plans, AI tools, translations), and what does it change in your study of the Word?',
          hint: 'That way I know what to protect and what to deepen.',
        },
        {
          title:
            'What still frustrates you, gets in your way, or feels incomplete?',
          hint: 'It could be a bug, slowness, an AI answer that did not help, or something you expected from Pro and did not find.',
        },
        {
          title: 'Which new feature would make Pro worth even more to you?',
          hint: 'If you have a specific idea, even better.',
        },
      ],
      outro: [
        'Every answer directly shapes what I build next. May God bless your life, your family and your studies.',
      ],
      signOff: 'With gratitude,',
    },
    common: {
      author: 'Eduardo',
      brand: 'Nascente',
      unsubscribe: 'I no longer want to receive these emails',
      unsubscribeNote:
        'You are receiving this email because you have a Nascente account.',
    },
  },
};
