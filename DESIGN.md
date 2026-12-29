# Règles de style

Une salle de cinéma dans le noir, un ticket à la main : fond bleu pétrole, une seule couleur vive, et des formes qui rappellent le billet.

- **Couleurs** : toujours par les variables de `public/style.css`, définies en sombre et en clair. L'abricot (`--primary`) signale ce qui se touche ou ce qui avance ; le vert (`--done`) ce qui est vu ; le bleu (`--info`) ce qui arrive ; l'or (`--accent`) les chiffres et les notes.
- **La bande** (`strip()`) : une saison découpée en épisodes, les vus sont pleins. Trait continu au-delà de 30. C'est l'élément reconnaissable de l'app : ne pas la remplacer par un pourcentage.
- **Le poinçon** (`.check`) : bouton rond pour cocher. 48 px dans les listes.
- **Texte** : titres et grands chiffres en Sofia Sans Condensed, le reste dans la police du système.
- **Arrondis** : images 8 px, commandes 10 px, blocs 16 px.
- **Logo** : trois affiches en éventail (film, série, manga), celle de devant porte une bulle de manga et un bouton lecture. Sous 48 px, sans la bulle (`favicon-32.png`).
- **Icônes** : Lucide seulement, trait de 2.
- **Toucher** : zones de 44 px, retour visible à l'appui ; survol réservé à la souris.
- **Fluidité** : l'action s'affiche avant la réponse du serveur, et revient en arrière avec un message en cas d'échec. Un écran déjà affiché est mis à jour sur place (`show()`), jamais vidé.
